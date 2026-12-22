import { describe, expect, it } from 'vitest';
import { goldenConfig, readFixture } from '../../test/helpers.js';
import type { TranslatedRequest } from '../../types.js';
import { createRouter } from '../index.js';
import { MemorySessionStore } from '../memory-store.js';

const read = (name: string) => readFixture<TranslatedRequest>(`golden/translated/${name}.json`);
const routed = async (t: TranslatedRequest, firstMessage: 'seeded' | 'plain' = 'seeded') => {
  const plan = await createRouter({ ...goldenConfig(), firstMessage }).route(t);
  return { plan, entries: await plan.sessionStore.load({ projectKey: 'x', sessionId: plan.sessionId }) };
};

describe('router', () => {
  it.each(['first-message-plain', 'first-message-lorebook', 'edit', 'mid-system-consecutive', 'continue', 'image'])(
    'stores the whole chat with the live message last (case E): %s',
    async (name) => {
      const t = read(name);
      const { plan, entries } = await routed(t);
      expect(plan.case).toBe('E');
      // The history and the live message, and nothing of Forkline's own.
      expect(entries).toHaveLength(t.history.length + 1);
      for (const [index, entry] of entries!.entries()) {
        expect(entry.parentUuid).toBe(index === 0 ? null : entries![index - 1]!.uuid);
        expect(entry.sessionId).toBe(plan.sessionId);
      }
      const live = entries!.at(-1)!;
      expect(live).toMatchObject({ type: 'user', message: { role: 'user' }, queueSkipSlashCommands: true, queueSkipAttachments: true });
      expect(Date.now() - Date.parse(live.timestamp as string)).toBeLessThan(60_000);
    },
  );

  it('with firstMessage "plain", stores the history only (case D), or nothing when there is none (case A)', async () => {
    for (const name of ['first-message-lorebook', 'edit']) {
      const { plan, entries } = await routed(read(name), 'plain');
      expect(plan.case).toBe('D');
      expect(entries).toHaveLength(read(name).history.length);
      expect(entries!.some((entry) => 'queueSkipSlashCommands' in entry)).toBe(false);
    }
    const first = await routed(read('first-message-plain'), 'plain');
    expect(first.plan.case).toBe('A');
    expect(first.entries).toBeNull();
  });

  it('gives each request its own session and store', async () => {
    const router = createRouter(goldenConfig());
    const [first, second] = [await router.route(read('edit')), await router.route(read('edit'))];
    expect(second.sessionId).not.toBe(first.sessionId);
    expect(second.sessionStore).not.toBe(first.sessionStore);
  });
});

describe('MemorySessionStore', () => {
  const key = { projectKey: 'p', sessionId: 's' };
  it('keeps call order and de-duplicates by uuid, but always appends entries without one', async () => {
    const store = new MemorySessionStore();
    await store.append(key, [{ type: 'user', uuid: 'a' }, { type: 'mode' }]);
    await store.append({ ...key, projectKey: 'other' }, [{ type: 'user', uuid: 'a' }, { type: 'assistant', uuid: 'b' }, { type: 'mode' }]);
    const types = (await store.load(key))?.map((e) => `${e.type}:${e.uuid ?? ''}`);
    expect(types).toEqual(['user:a', 'mode:', 'assistant:b', 'mode:']);
  });
  it('returns null for an unknown session and ignores subpath keys', async () => {
    const store = new MemorySessionStore();
    expect(await store.load(key)).toBeNull();
    await store.append({ ...key, subpath: 'subagents/agent-1' }, [{ type: 'user', uuid: 'a' }]);
    expect(await store.load(key)).toBeNull();
    expect(await store.load({ ...key, subpath: 'subagents/agent-1' })).toBeNull();
  });
});
