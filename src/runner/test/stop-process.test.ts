import { spawn, type ChildProcess } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { stopProcessOnAbort } from '../stop-process.js';

/** Does not end on its own, or when its input closes. */
const sleeper = (name: string): ChildProcess => spawn(process.execPath, ['-e', 'console.log("up"); setInterval(() => {}, 1000)', '--', `--resume=${name}`]);
const up = (child: ChildProcess) => new Promise<void>((resolve) => void child.stdout!.once('data', () => resolve()));
const exit = (child: ChildProcess) => new Promise((resolve) => child.once('exit', (_code, signal) => resolve(signal)));

describe('stopProcessOnAbort', () => {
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
