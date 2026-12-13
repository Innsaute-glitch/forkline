// Router. Forkline keeps no sessions: every run gets a fresh in-memory store.
// - D: the history holds a user or assistant message. Rebuilt, then seeded.
// - E: firstMessage "seeded" and no user or assistant message in history (a first message, maybe
//   with system entries after it). Seeded, with the live message as the last entry.
// - A: firstMessage "plain" and an empty history. Nothing seeded; the fallback.
import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { release, type } from 'node:os';
import { delimiter, join } from 'node:path';
import type { Config } from '../config.js';
import type { Logger } from '../logger.js';
import { buildEntries, buildLiveEntry, buildSeedEntries, type SeedFacts } from '../transcript/index.js';
import type { RoutePlan, Router, TranslatedRequest } from '../types.js';
import { MemorySessionStore } from './memory-store.js';

/** Adapters key on sessionId only; the SDK derives the real projectKey itself. */
const PROJECT_KEY = '';

const pad = (value: number): string => String(value).padStart(2, '0');

/** The local date, which is what Claude Code uses. */
function localDate(now: Date): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function realWorkDir(workDir: string): string {
  try {
    return realpathSync(workDir);
  } catch {
    return workDir;
  }
}

/**
 * The env allow-list withholds SHELL, so Claude Code picks one itself: zsh if it is anywhere on
 * PATH, otherwise bash.
 */
export function detectShell(path = process.env.PATH ?? ''): string {
  return path.split(delimiter).some((dir) => dir && existsSync(join(dir, 'zsh'))) ? 'zsh' : 'bash';
}

/**
 * The scratchpad folder Claude Code names in its environment under a non-SDK entrypoint label:
 * `/tmp/claude-<uid>/<workDir with every non-alphanumeric as '-'>/<sessionId>/scratchpad`. The
 * subprocess gets no TMPDIR, so the root is always `/tmp`. Null where there is no uid (not POSIX).
 * If this ever stops matching, the scratchpad text comes back; regression check 19 catches that.
 */
export function scratchpadPath(
  workDir: string,
  sessionId: string,
  uid: number | null = process.getuid?.() ?? null,
): string | null {
  if (uid === null) return null;
  return `/tmp/claude-${uid}/${workDir.replace(/[^a-zA-Z0-9]/g, '-')}/${sessionId}/scratchpad`;
}

function seedFacts(config: Config, claudeModel: string, sessionId: string): SeedFacts {
  const model = config.models.find((candidate) => candidate.claudeModel === claudeModel);
  const workDir = realWorkDir(config.paths.workDir);
  return {
    workDir,
    platform: process.platform,
    shell: detectShell(),
    osVersion: `${type()} ${release()}`,
    today: localDate(new Date()),
    identity:
      model?.marketingName && model.knowledgeCutoff
        ? { modelId: claudeModel, marketingName: model.marketingName, knowledgeCutoff: model.knowledgeCutoff }
        : null,
    // Only the own label makes Claude Code report a scratchpad; without it the snapshot stays as it was.
    scratchpadDirectory: config.ownLabel ? scratchpadPath(workDir, sessionId) : null,
  };
}

export function createRouter(config: Config, _log: Logger): Router {
  return {
    async route(translated: TranslatedRequest): Promise<RoutePlan> {
      const sessionId = randomUUID();
      const sessionStore = new MemorySessionStore();
      const firstMessage = !translated.history.some((item) => item.role !== 'system');
      if (config.firstMessage === 'plain' && translated.history.length === 0) {
        return { case: 'A', sessionId, sessionStore, lockKey: null };
      }
      const caseE = config.firstMessage === 'seeded' && firstMessage;
      const ctx = {
        sessionId,
        model: translated.claudeModel,
        newUuid: randomUUID,
        now: () => new Date().toISOString(),
      };
      const entries = buildEntries(translated.history, ctx);
      const seeds = buildSeedEntries(
        entries.at(-1)?.uuid ?? null,
        seedFacts(config, translated.claudeModel, sessionId),
        ctx,
      );
      const live = caseE ? [buildLiveEntry(seeds.at(-1)?.uuid ?? null, translated.livePrompt, ctx)] : [];
      await sessionStore.append({ projectKey: PROJECT_KEY, sessionId }, [...entries, ...seeds, ...live]);
      return { case: caseE ? 'E' : 'D', sessionId, sessionStore, resume: sessionId, lockKey: null };
    },
    async record() {},
    close() {},
  };
}
