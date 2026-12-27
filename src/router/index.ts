// Router. Forkline keeps no sessions: every run gets a fresh in-memory store. Only the cache split
// and the log's `firstChange` remember something between requests, as hashes.
// - E: the whole chat is stored, with the live message as its last entry.
// - firstMessage "plain", the fallback: the live message goes as a prompt instead. D when there is a
//   history to store, A when there is none.
import { randomUUID } from 'node:crypto';
import type { Config } from '../config.js';
import { buildEntries, buildLiveEntry } from '../transcript/index.js';
import type { RoutePlan, Router, TranslatedRequest } from '../types.js';
import { createCacheSplitter } from './cache-split.js';
import { createChangeFinder } from './first-change.js';
import { MemorySessionStore } from './memory-store.js';

/** Adapters key on sessionId only; the SDK derives the real projectKey itself. */
const PROJECT_KEY = '';

export function createRouter(config: Config): Router {
  const findSplit = createCacheSplitter();
  const findChange = createChangeFinder();
  return {
    async route(translated: TranslatedRequest): Promise<RoutePlan> {
      const sessionId = randomUUID();
      const sessionStore = new MemorySessionStore();
      const cacheSplit = config.manualDynamicCache ? translated.markedSplit : findSplit(translated);
      const remembered = { ...(cacheSplit === undefined ? {} : { cacheSplit }), firstChange: findChange(translated) };
      const plain = config.firstMessage === 'plain';
      if (plain && translated.history.length === 0) return { case: 'A', sessionId, sessionStore, ...remembered };
      const ctx = {
        sessionId,
        model: translated.claudeModel,
        newUuid: randomUUID,
        now: () => new Date().toISOString(),
      };
      const entries = buildEntries(translated.history, ctx);
      if (!plain) entries.push(buildLiveEntry(entries.at(-1)?.uuid ?? null, translated.livePrompt, ctx));
      await sessionStore.append({ projectKey: PROJECT_KEY, sessionId }, entries);
      return { case: plain ? 'D' : 'E', sessionId, sessionStore, ...remembered };
    },
  };
}
