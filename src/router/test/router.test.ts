import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { INJECTED_TEXT_FILLER } from '../../constants.js';
import { createLogger } from '../../logger.js';
import { goldenConfig, readFixture } from '../../test/helpers.js';
import type { TranslatedRequest } from '../../types.js';
import { createRouter, detectShell } from '../index.js';
import { ownLabelProblem, scratchpadPath } from '../../transcript/index.js';
import { MemorySessionStore } from '../memory-store.js';

const router = () => createRouter(goldenConfig(), createLogger('silent'));

describe('router v0', () => {
  const plainRouter = () => createRouter({ ...goldenConfig(), firstMessage: 'plain' }, createLogger('silent'));

  it('routes a first message to case E: seeds, then the live message as the last entry', async () => {
    const t = readFixture<TranslatedRequest>('golden/translated/first-message-plain.json');
    expect(t.history).toEqual([]);
    const plan = await router().route(t);
    expect(plan).toMatchObject({ case: 'E', lockKey: null });
    expect(plan.resume).toBe(plan.sessionId);
    const entries = (await plan.sessionStore.load({ projectKey: 'x', sessionId: plan.sessionId }))!;
    // goldenConfig has no model identity: environment and date seeds, then the live entry.
    expect(entries.map((e) => e.type)).toEqual(['attachment', 'attachment', 'user']);
    const live = entries.at(-1)!;
    expect(live).toMatchObject({
      parentUuid: entries[1]!.uuid,
      sessionId: plan.sessionId,
      type: 'user',
      message: { role: 'user', content: t.livePrompt.content },
      queueSkipSlashCommands: true,
      queueSkipAttachments: true,
    });
    expect(Date.now() - Date.parse(live.timestamp as string)).toBeLessThan(60_000);
  });

  it('routes a first message with system entries after it to case E, those entries first', async () => {
    const t = readFixture<TranslatedRequest>('golden/translated/first-message-lorebook.json');
    expect(t.history.every((item) => item.role === 'system')).toBe(true);
    const plan = await router().route(t);
    expect(plan.case).toBe('E');
    const entries = (await plan.sessionStore.load({ projectKey: 'x', sessionId: plan.sessionId }))!;
    expect(entries).toHaveLength(t.history.length + 3);
    expect(entries.at(-1)).toMatchObject({ type: 'user', queueSkipSlashCommands: true });
    for (const [index, entry] of entries.entries()) expect(entry.parentUuid).toBe(index === 0 ? null : entries[index - 1]!.uuid);
  });

  it('with firstMessage "plain": an empty history is case A, a system-only history is case D', async () => {
    const lore = await plainRouter().route(readFixture<TranslatedRequest>('golden/translated/first-message-lorebook.json'));
    expect(lore.case).toBe('D');
    const entries = (await lore.sessionStore.load({ projectKey: 'x', sessionId: lore.sessionId }))!;
    expect(entries.some((e) => e.type === 'user')).toBe(false);
  });

  it('routes an empty history to case A with an empty store, with firstMessage "plain"', async () => {
    const t = readFixture<TranslatedRequest>('golden/translated/first-message-plain.json');
    expect(t.history).toEqual([]);
    const plan = await plainRouter().route(t);
    expect(plan).toMatchObject({ case: 'A', lockKey: null });
    expect(plan.resume).toBeUndefined();
    expect(plan.forkSession).toBeUndefined();
    expect(await plan.sessionStore.load({ projectKey: 'x', sessionId: plan.sessionId })).toBeNull();
  });

  it('routes a history with a user or assistant message to case D with the session seeded, no live entry', async () => {
    const t = readFixture<TranslatedRequest>('golden/translated/mid-system-consecutive.json');
    const plan = await router().route(t);
    expect(plan.case).toBe('D');
    expect(plan.resume).toBe(plan.sessionId);
    expect(plan.lockKey).toBeNull();
    const entries = await plan.sessionStore.load({ projectKey: 'ignored', sessionId: plan.sessionId });
    // goldenConfig has no model identity, so the seeds are environment and date only.
    expect(entries).toHaveLength(t.history.length + 2);
    expect(entries?.[0]).toMatchObject({ sessionId: plan.sessionId, parentUuid: null });
  });

  it('chains seeds after the history, using the model identity from config', async () => {
    const config = goldenConfig();
    config.models[0] = { ...config.models[0]!, marketingName: 'Sonnet 5.5', knowledgeCutoff: 'June 2026' };
    const t = readFixture<TranslatedRequest>('golden/translated/edit.json');
    const plan = await createRouter(config, createLogger('silent')).route(t);
    const entries = (await plan.sessionStore.load({ projectKey: 'x', sessionId: plan.sessionId }))!;
    const seeds = entries.slice(t.history.length);
    const attachment = (index: number) => seeds[index]!.attachment as Record<string, unknown>;
    expect(seeds.map((seed) => attachment(seeds.indexOf(seed)).type)).toEqual(['environment', 'model', 'date']);
    expect(attachment(1).identity).toEqual({ modelId: t.claudeModel, marketingName: 'Sonnet 5.5', knowledgeCutoff: 'June 2026' });
    expect(attachment(2).date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    for (const [index, seed] of seeds.entries()) {
      expect(seed.parentUuid).toBe(entries[t.history.length + index - 1]!.uuid);
      expect(seed.rendered).toEqual([{ content: INJECTED_TEXT_FILLER }]);
      expect(seed.renderedRole).toBe('system');
    }
  });

  it('seeds the scratchpad path only with the own label, and nothing on case A (EL-2, EL-3)', async () => {
    const workDir = mkdtempSync(join(tmpdir(), 'forkline.el2_'));
    const config = { ...goldenConfig(), paths: { ...goldenConfig().paths, workDir } };
    const environment = async (on: boolean, fixture: string) => {
      const plan = await createRouter({ ...config, ownLabel: on }, createLogger('silent')).route(
        readFixture<TranslatedRequest>(fixture),
      );
      const entries = (await plan.sessionStore.load({ projectKey: 'x', sessionId: plan.sessionId }))!;
      const seed = entries.find((e) => (e.attachment as { type?: string } | undefined)?.type === 'environment');
      return { plan, snapshot: (seed?.attachment as { snapshot: Record<string, unknown> }).snapshot };
    };
    for (const fixture of ['golden/translated/first-message-plain.json', 'golden/translated/edit.json']) {
      const off = await environment(false, fixture);
      expect(Object.keys(off.snapshot)).toEqual([
        'workingDirectory', 'isWorktree', 'isGitRepo', 'additionalWorkingDirectories', 'platform', 'shell', 'osVersion',
        'hasNoTools',
      ]);
      // Claude Code 2.1.354 sends its "You have no tools..." text unless this matches its own value.
      expect(off.snapshot.hasNoTools).toBe(true);
      const on = await environment(true, fixture);
      expect(on.snapshot.scratchpadDirectory).toBe(scratchpadPath(realpathSync(workDir), on.plan.sessionId));
      expect(on.snapshot.scratchpadDirectory).toMatch(/^\/tmp\/claude-\d+\/-tmp-forkline-el2-[^/]+\/[0-9a-f-]{36}\/scratchpad$/);
    }
    const plain = await createRouter({ ...config, ownLabel: true, firstMessage: 'plain' }, createLogger('silent')).route(
      readFixture<TranslatedRequest>('golden/translated/first-message-plain.json'),
    );
    expect(plain.case).toBe('A');
    expect(await plain.sessionStore.load({ projectKey: 'x', sessionId: plain.sessionId })).toBeNull();
  });

  it('builds the scratchpad path as Claude Code does: every non-alphanumeric becomes a dash (EL-2)', () => {
    expect(scratchpadPath('/home/u/.forkline-dev/work_1', 'sid', 1000)).toBe('/tmp/claude-1000/-home-u--forkline-dev-work-1/sid/scratchpad');
    expect(scratchpadPath('/w', 'sid', null)).toBeNull();
  });

  it('names what stops the own label from working: no uid, or a work folder path over 200 characters', () => {
    expect(ownLabelProblem('/home/u/work', 1000)).toBeNull();
    expect(ownLabelProblem('/home/u/work', null)).toMatch(/no user id/);
    expect(ownLabelProblem(`/${'a'.repeat(199)}`, 1000)).toBeNull();
    expect(ownLabelProblem(`/${'a'.repeat(200)}`, 1000)).toMatch(/over 200 characters/);
  });

  it('gives each request its own session and store, also after forceRebuild', async () => {
    const t = readFixture<TranslatedRequest>('golden/translated/edit.json');
    const r = router();
    const first = await r.route(t);
    const second = await r.route(t, { forceRebuild: true });
    expect(second.sessionId).not.toBe(first.sessionId);
    expect(second.sessionStore).not.toBe(first.sessionStore);
    await expect(r.record({ translated: t, plan: first, replyText: 'x' })).resolves.toBeUndefined();
    expect(() => r.close()).not.toThrow();
  });
});

describe('detectShell', () => {
  it('finds zsh anywhere on PATH, otherwise bash', () => {
    const dir = mkdtempSync(join(tmpdir(), 'forkline-shell-'));
    writeFileSync(join(dir, 'zsh'), '');
    expect(detectShell(`/nowhere${delimiter}${dir}`)).toBe('zsh');
    expect(detectShell('/nowhere')).toBe('bash');
    expect(detectShell('')).toBe('bash');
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
