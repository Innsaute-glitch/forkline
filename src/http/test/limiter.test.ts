import { describe, expect, it } from 'vitest';
import { createLimiter } from '../limiter.js';

const cfg = (over: Partial<{ maxActive: number; maxQueued: number; queueTimeoutMs: number }> = {}) => ({
  maxActive: 1,
  maxQueued: 1,
  queueTimeoutMs: 1000,
  ...over,
});

async function slot(l: ReturnType<typeof createLimiter>, signal?: AbortSignal) {
  const r = await l.acquireSlot(signal);
  if (!r.ok) throw new Error(`no slot: ${r.reason}`);
  return r;
}

describe('slots', () => {
  it('takes up to maxActive, queues, then reports queue-full (503)', async () => {
    const l = createLimiter(cfg());
    const a = await slot(l);
    const queued = l.acquireSlot();
    expect(l.stats()).toEqual({ active: 1, queued: 1 });
    const full = await l.acquireSlot();
    expect(full).toMatchObject({ ok: false, reason: 'queue-full', error: { code: 'queue-full', status: 503 } });
    a.release();
    const b = await queued;
    expect(b.ok).toBe(true);
    expect(l.stats()).toEqual({ active: 1, queued: 0 });
    if (b.ok) b.release();
    expect(l.stats()).toEqual({ active: 0, queued: 0 });
  });

  it('release is idempotent', async () => {
    const l = createLimiter(cfg({ maxActive: 2 }));
    const a = await slot(l);
    await slot(l);
    a.release();
    a.release();
    expect(l.stats().active).toBe(1);
  });

  it('serves the queue in arrival order', async () => {
    const l = createLimiter(cfg({ maxQueued: 3 }));
    const a = await slot(l);
    const order: number[] = [];
    const waits = [1, 2, 3].map((n) => l.acquireSlot().then((r) => { order.push(n); if (r.ok) r.release(); }));
    a.release();
    await Promise.all(waits);
    expect(order).toEqual([1, 2, 3]);
    expect(l.stats()).toEqual({ active: 0, queued: 0 });
  });

  it('times out of the queue with queue-full', async () => {
    const l = createLimiter(cfg({ queueTimeoutMs: 20 }));
    await slot(l);
    const r = await l.acquireSlot();
    expect(r).toMatchObject({ ok: false, reason: 'queue-full' });
    expect(l.stats().queued).toBe(0);
  });

  it('leaves the queue when the signal aborts, and does not take the slot later', async () => {
    const l = createLimiter(cfg());
    const a = await slot(l);
    const ctl = new AbortController();
    const waiting = l.acquireSlot(ctl.signal);
    ctl.abort();
    expect(await waiting).toEqual({ ok: false, reason: 'aborted' });
    expect(l.stats().queued).toBe(0);
    a.release();
    expect(l.stats().active).toBe(0);
  });

  it('an already-aborted signal gets nothing', async () => {
    const l = createLimiter(cfg());
    const ctl = new AbortController();
    ctl.abort();
    expect(await l.acquireSlot(ctl.signal)).toEqual({ ok: false, reason: 'aborted' });
    expect(l.stats().active).toBe(0);
  });

  it('maxQueued 0 never queues', async () => {
    const l = createLimiter(cfg({ maxQueued: 0 }));
    await slot(l);
    expect(await l.acquireSlot()).toMatchObject({ ok: false, reason: 'queue-full' });
  });
});
