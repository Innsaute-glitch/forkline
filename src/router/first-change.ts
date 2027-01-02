// Says where a request first differs from the closest earlier one, for the log. The cache only fits up to
// that place, so it shows what a client changes between two requests. Hashes only, in memory, never text.
import { createHash } from 'node:crypto';
import type { ChatItem, HistoryItem, TranslatedRequest } from '../types.js';

/** As long as Claude Code asks the API to keep a cached prompt. */
const CACHE_MS = 60 * 60 * 1000;
const MAX_REQUESTS = 50;

interface Part {
  hash: string;
  /** Where it is, for the log. Holds numbers and a role, never content. */
  place: string;
}

const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('base64').slice(0, 22);

/** The chat in the order the model gets it: a system message directly before a user message lands after it. */
export function inRequestOrder(history: readonly HistoryItem[], livePrompt: ChatItem): HistoryItem[] {
  const ordered: HistoryItem[] = [];
  let held: HistoryItem[] = [];
  for (const item of [...history, livePrompt]) {
    if (item.role === 'system') {
      held.push(item);
      continue;
    }
    if (item.role === 'user') ordered.push(item, ...held);
    else ordered.push(...held, item);
    held = [];
  }
  return ordered;
}

function partsOf({ claudeModel, tools, systemPrompt, history, livePrompt }: TranslatedRequest): Part[] {
  const messages = inRequestOrder(history, livePrompt);
  const live = messages.lastIndexOf(livePrompt);
  const notes = messages.length - live - 1;
  return [
    // The cache is per model.
    { hash: hash([claudeModel, tools ?? []]), place: 'tools' },
    ...systemPrompt.map((text, index) => ({ hash: hash(text), place: `system ${index + 1}/${systemPrompt.length}` })),
    ...messages.map((item, index) => ({
      hash: hash(item),
      place: index > live ? `note ${index - live}/${notes} after the latest message` : `message ${index + 1}/${live + 1} (${item.role})`,
    })),
  ];
}

/**
 * Returns, per request, the first place that differs from the earlier request of the last hour with the
 * longest beginning in common: `system 19/24`, `message 37/41 (user)`, `note 1/2 after the latest message`,
 * `end` when this one only stops earlier, or `none` when they are the same. Null when no earlier request
 * shares more than the tools and Forkline's own header.
 */
export function createChangeFinder(now: () => number = Date.now): (translated: TranslatedRequest) => string | null {
  let requests: { hashes: string[]; sentAt: number }[] = [];

  return (translated) => {
    const parts = partsOf(translated);
    const hashes = parts.map((part) => part.hash);
    const sentAt = now();
    requests = requests.filter((sent) => sentAt - sent.sentAt <= CACHE_MS);

    let shared = 0;
    let same = false;
    for (const sent of requests) {
      let length = 0;
      while (length < hashes.length && hashes[length] === sent.hashes[length]) length++;
      shared = Math.max(shared, length);
      if (length === hashes.length && length === sent.hashes.length) same = true;
    }
    requests.push({ hashes, sentAt });
    if (requests.length > MAX_REQUESTS) requests.shift();

    if (same) return 'none';
    return shared <= 2 ? null : (parts[shared]?.place ?? 'end');
  };
}
