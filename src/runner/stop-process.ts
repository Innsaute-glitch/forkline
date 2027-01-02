// Ends Claude Code at once on an abort, and for good. The SDK alone closes its input, sends SIGTERM about 2 s
// later and SIGKILL 5 s after that, and Claude keeps writing until then. Once the process has been sent a
// signal by someone else, as here, the SDK leaves it at that, so the SIGKILL has to be sent from here too.
//
// Forkline only watches the start, through Node's own notice of a new child process. Don't use the SDK's
// `spawnClaudeCodeProcess` for this: with it the SDK leaves out `--await-initialize`, Claude Code runs the
// stored message before the system prompt arrives, and its own 8 KB prompt goes out instead (measured on
// 0.3.354). If this watcher ever finds nothing, the SDK's own two signals are what is left.
import type { ChildProcess } from 'node:child_process';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';

const CHANNEL = 'child_process';

/** How long a process has to end after SIGTERM before it gets SIGKILL. */
const KILL_AFTER_MS = 2000;

/** Processes that were told to stop and have not exited. */
const stopping = new Set<ChildProcess>();

/** How many of them there are. The server does not exit while there is one: the SIGKILL would go with it. */
export const stoppingProcesses = (): number => stopping.size;

/** SIGTERM, then SIGKILL if the process is still there. Not tied to the watcher, which may be gone by then. */
function terminate(child: ChildProcess): void {
  // Never started, or gone already.
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  const timer = setTimeout(() => void child.kill('SIGKILL'), KILL_AFTER_MS);
  // The running process keeps Node alive; the timer must not.
  timer.unref();
  stopping.add(child);
  child.once('exit', () => {
    clearTimeout(timer);
    stopping.delete(child);
  });
  child.kill('SIGTERM');
}

/** Signals the process whose arguments name `sessionId`, unique to a run, when `stop` aborts. Returns the cleanup. */
export function stopProcessOnAbort(sessionId: string, stop: AbortSignal): () => void {
  let child: ChildProcess | undefined;
  const end = (): void => {
    if (child) terminate(child);
  };
  const onSpawn = (message: unknown): void => {
    const started = (message as { process: ChildProcess }).process;
    // Not filled in yet: Node announces the process before it is running.
    queueMicrotask(() => {
      if (child || !started.spawnargs?.some((arg) => arg.endsWith(sessionId))) return;
      child = started;
      if (stop.aborted) end();
    });
  };
  subscribe(CHANNEL, onSpawn);
  stop.addEventListener('abort', end, { once: true });
  return () => {
    unsubscribe(CHANNEL, onSpawn);
    stop.removeEventListener('abort', end);
  };
}
