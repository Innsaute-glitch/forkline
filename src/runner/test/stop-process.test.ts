import { spawn, type ChildProcess } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { stopProcessOnAbort, stoppingProcesses } from '../stop-process.js';

/** Does not end on its own, or when its input closes. */
const sleeper = (name: string): ChildProcess => spawn(process.execPath, ['-e', 'console.log("up"); setInterval(() => {}, 1000)', '--', `--resume=${name}`]);
const up = (child: ChildProcess) => new Promise<void>((resolve) => void child.stdout!.once('data', () => resolve()));
const exit = (child: ChildProcess) => new Promise((resolve) => child.once('exit', (_code, signal) => resolve(signal)));

/** Like `sleeper`, and SIGTERM does not end it either. */
const stubborn = (name: string): ChildProcess =>
  spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => {}); console.log("up"); setInterval(() => {}, 1000)', '--', `--resume=${name}`]);

describe('stopProcessOnAbort', () => {
  it('kills a process that ignores SIGTERM about 2 s later, also after the cleanup', async () => {
    const stop = new AbortController();
    const done = stopProcessOnAbort('deaf', stop.signal);
    const child = stubborn('deaf');
    await up(child);
    const exited = exit(child);
    const from = performance.now();
    stop.abort();
    done();
    const signal = await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 3500, 'still running'))]);
    if (signal === 'still running') child.kill('SIGKILL');
    expect(signal).toBe('SIGKILL');
    expect(performance.now() - from).toBeGreaterThan(1900);
    expect(stoppingProcesses()).toBe(0);
  });

  it('sends nothing more to a process that ended on SIGTERM', async () => {
    const stop = new AbortController();
    const done = stopProcessOnAbort('polite', stop.signal);
    const child = sleeper('polite');
    await up(child);
    const kill = vi.spyOn(child, 'kill');
    const exited = exit(child);
    stop.abort();
    done();
    await exited;
    await new Promise((resolve) => setTimeout(resolve, 2200));
    expect(kill.mock.calls).toEqual([['SIGTERM']]);
    expect(stoppingProcesses()).toBe(0);
  });

  it('ends the process of its own session at once, and no other', async () => {
    const stop = new AbortController();
    const done = stopProcessOnAbort('mine', stop.signal);
    const [other, mine] = [sleeper('other'), sleeper('mine')];
    await Promise.all([up(other), up(mine)]);
    const exited = exit(mine);
    stop.abort();
    expect(await exited).toBe('SIGTERM');
    expect(other.exitCode ?? other.signalCode).toBeNull();
    done();
    other.kill();
  });

  it('ends a process that starts after the stop', async () => {
    const done = stopProcessOnAbort('late', AbortSignal.abort());
    expect(await exit(sleeper('late'))).toBe('SIGTERM');
    done();
  });

  it('leaves the process alone after the cleanup', async () => {
    const stop = new AbortController();
    const done = stopProcessOnAbort('kept', stop.signal);
    const child = sleeper('kept');
    await up(child);
    done();
    stop.abort();
    expect(child.killed).toBe(false);
    child.kill();
  });
});
