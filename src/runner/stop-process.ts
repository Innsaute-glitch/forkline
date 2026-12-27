// Ends Claude Code at once on an abort. The SDK alone closes its input and waits about 2 s before it
// kills it, and Claude keeps writing in that time.
//
// Forkline only watches the start, through Node's own notice of a new child process. Don't use the SDK's
// `spawnClaudeCodeProcess` for this: with it the SDK leaves out `--await-initialize`, Claude Code runs the
// stored message before the system prompt arrives, and its own 8 KB prompt goes out instead (measured on
// 0.3.354). If this watcher ever finds nothing, the SDK's 2 s wait is what is left.
import type { ChildProcess } from 'node:child_process';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';

const CHANNEL = 'child_process';

/** Signals the process whose arguments name `sessionId`, unique to a run, when `stop` aborts. Returns the cleanup. */
export function stopProcessOnAbort(sessionId: string, stop: AbortSignal): () => void {
  let child: ChildProcess | undefined;
  const end = (): void => void child?.kill('SIGTERM');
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
