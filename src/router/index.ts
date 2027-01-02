// Router. Forkline keeps no sessions: every run gets a fresh in-memory store. Between requests the cache
// split and the log's `firstChange` remember hashes, and the thinking memory the thinking of tool steps.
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
import { createThinkingMemory } from './thinking-memory.js';

/** Adapters key on sessionId only; the SDK derives the real projectKey itself. */
const PROJECT_KEY = '';

export function createRouter(config: Config): Router {
  const findSplit = createCacheSplitter();
  const findChange = createChangeFinder();
  const recall = createThinkingMemory({ allReplies: config.keepAllThinking });
  return {
    async route(translated: TranslatedRequest): Promise<RoutePlan> {
      const sessionId = randomUUID();
      const sessionStore = new MemorySessionStore();
      // Thinking is signed for the system prompt as it was split then, so that split comes first.
      const marked = config.manualDynamicCache ? { at: translated.markedSplit } : undefined;
      const { thinking, split, remember } = recall(translated, marked);
      const cacheSplit = marked ? marked.at : findSplit(translated, split);
      const remembered = { ...(cacheSplit === undefined ? {} : { cacheSplit }), firstChange: findChange(translated) };
      const plain = config.firstMessage === 'plain';
      if (plain && translated.history.length === 0) return { case: 'A', sessionId, sessionStore, ...remembered };
      const ctx = {
        sessionId,
        model: translated.claudeModel,
        newUuid: randomUUID,
        now: () => new Date().toISOString(),
      };
      const entries = buildEntries(translated.history, ctx, thinking);
      if (!plain) entries.push(buildLiveEntry(entries.at(-1)?.uuid ?? null, translated.livePrompt, ctx));
      await sessionStore.append({ projectKey: PROJECT_KEY, sessionId }, entries);
      return { case: plain ? 'D' : 'E', sessionId, sessionStore, ...remembered, thinkingRestored: thinking.size, onReply: (blocks) => remember(blocks, cacheSplit) };
    },
  };
}
