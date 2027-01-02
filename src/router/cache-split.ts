// The automatic cache split. A client's system text is often the same for its first part and changes
// further on. Sent as one piece, any change means all of it is written to the cache again. This picks
// how many leading system texts to cache on their own, by comparing the request with earlier ones.
// It keeps hashes only, in memory, and never the text. It does not need to know which chat a request
// belongs to: what counts is which beginnings are in the cache.
import { createHash } from 'node:crypto';
import type { TranslatedRequest } from '../types.js';
import { KEEP_MS } from './thinking-memory.js';

/** As long as Claude Code asks the API to keep a cached prompt. */
const CACHE_MS = 60 * 60 * 1000;
const MAX_REQUESTS = 200;

interface Sent {
  /** One hash per system text. */
  hashes: string[];
  /** Where it was split, if it was. */
  split: number | undefined;
  sentAt: number;
}

const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('base64');

const sharedLength = (a: readonly string[], b: readonly string[]): number => {
  let length = 0;
  while (length < a.length && length < b.length && a[length] === b[length]) length++;
  return length;
};

/** Returns, per request, how many leading system texts to cache on their own, or undefined for no split. */
export function createCacheSplitter(now: () => number = Date.now): (translated: TranslatedRequest) => number | undefined {
  /** Oldest first, each different list of texts once. */
  let requests: Sent[] = [];

  return ({ claudeModel, systemPrompt, history }) => {
    const hasToolSteps = history.some((item) => item.role === 'assistant' && item.toolCalls !== undefined);
    // The cache is per model, so the model is part of the first hash.
    const hashes = systemPrompt.map((text, index) => hash(index === 0 ? [claudeModel, text] : text));
    const sentAt = now();
    requests = requests.filter((sent) => sentAt - sent.sentAt <= KEEP_MS);

    /**
     * The longest beginning that an earlier request left in the cache as a piece of its own. A request
     * that was not split leaves none: its cache does not fit a split prompt, even with the same beginning.
     */
    let cached = 0;
    /** How much of its beginning this request has in common with each earlier one. */
    const shared: number[] = [];
    let same: Sent | undefined;
    for (const sent of requests) {
      const length = sharedLength(sent.hashes, hashes);
      const cacheGone = sentAt - sent.sentAt > CACHE_MS;
      if (length === hashes.length && length === sent.hashes.length && (!cacheGone || hasToolSteps)) same = sent;
      if (cacheGone) continue;
      // All of this request is no split, and Forkline's own header alone is not worth one.
      if (length <= 1 || length === hashes.length) continue;
      shared.push(length);
      if (sent.split !== undefined && sent.split <= length) cached = Math.max(cached, sent.split);
    }

    const size = (count: number): number => systemPrompt.slice(0, count).reduce((sum, text) => sum + text.length, 0);
    // A longer split writes all of it once more, to save the added part from then on. It is taken once
    // the requests that had the added part too would have saved as much as that costs. With nothing
    // cached all is written anyway, so the first request in common is enough.
    const longer = shared.filter((length) => {
      const others = shared.filter((other) => other >= length).length;
      return length > cached && others * (size(length) - size(cached)) >= size(length);
    });
    // The same texts again go out exactly as before: all of them are in the cache that way. After the
    // cache is gone too in a chat with tool steps, because their thinking is signed for that split.
    const split = same ? same.split : Math.max(cached, ...longer) || undefined;

    requests = requests.filter((sent) => sent !== same);
    requests.push({ hashes, split, sentAt });
    if (requests.length > MAX_REQUESTS) requests.shift();
    return split;
  };
}
