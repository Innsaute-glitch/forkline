// Puts the model's thinking back between tool steps. Clients do not return it in a form the API accepts,
// so without this the model makes a plan, calls a tool, and sees only the call on the next step.
// The thinking is kept in memory only, and only for replies that call tools. Each block is signed for
// exactly what stood before it, so it goes back only when that is unchanged: after an edit, a changed
// system prompt or a note that moved, it is left out. If the API refuses a block all the same, Claude
// Code sends the request once more without any thinking.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { ChatItem, HistoryItem, ReplyBlock, ThinkingBlock, TranslatedRequest } from '../types.js';
import { inRequestOrder } from './first-change.js';

/** Since the last use. The cache split remembers as long: another split makes the thinking invalid. */
export const KEEP_MS = 24 * 60 * 60 * 1000;
/** Characters of thinking, signatures included. The oldest go first. */
const MAX_SIZE = 20_000_000;

interface Kept {
  /** Hash of everything the model had before this reply. */
  before: string;
  /** Id of the reply whose thinking was the last one in that request, or null for none. */
  previous: string | null;
  blocks: ReplyBlock[];
  size: number;
  usedAt: number;
}

type Step = ChatItem & { toolCalls: NonNullable<ChatItem['toolCalls']> };

export interface Recalled {
  /** What to put in the assistant messages that get their thinking back. */
  thinking: ReadonlyMap<HistoryItem, ReplyBlock[]>;
  /** Call with the finished reply to this request, when it calls tools. */
  remember: (blocks: ReplyBlock[]) => void;
}

const isThinking = (block: ReplyBlock): block is ThinkingBlock => block.type === 'thinking' || block.type === 'redacted_thinking';
const isStep = (item: HistoryItem): item is Step => item.role === 'assistant' && item.toolCalls !== undefined && item.toolCalls.length > 0;
const hash = (...parts: unknown[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('base64');

/** A reply is known by its first tool call: the API gives every call an id of its own. */
const idOf = (blocks: ReplyBlock[]): string | null => blocks.find((block) => block.type === 'tool_use')?.id ?? null;

/** The arguments as the model wrote them, or undefined when they are not JSON: a client may have repaired them. */
function parsed(json: string): unknown {
  try {
    return JSON.parse(json || '{}');
  } catch {
    return undefined;
  }
}

/** The reply's blocks for this message, or null when the client sent something else than the model said. */
function blocksFor(item: Step, blocks: ReplyBlock[]): ReplyBlock[] | null {
  const calls = blocks.filter((block) => block.type === 'tool_use');
  const sameCalls =
    calls.length === item.toolCalls.length &&
    calls.every((call, index) => {
      const { id, name, input } = item.toolCalls[index]!;
      return call.id === id && call.name === name && isDeepStrictEqual(parsed(call.json), input);
    });
  if (!sameCalls) return null;

  const said = blocks.map((block) => (block.type === 'text' ? block.text : '')).join('');
  const sent = typeof item.content === 'string' ? item.content : item.content.map((part) => (part.type === 'text' ? part.text : '')).join('');
  // The API refuses a blank text block.
  if (said === sent) return blocks.filter((block) => block.type !== 'text' || block.text.trim() !== '');
  // Clients may trim a reply. That only matters to thinking that comes after the text.
  const first = blocks.findIndex((block) => !isThinking(block));
  if (said.trim() !== sent.trim() || blocks.slice(first).some(isThinking)) return null;
  return [...blocks.slice(0, first), ...(sent.trim() === '' ? [] : [{ type: 'text' as const, text: sent }]), ...calls];
}

export function createThinkingMemory(
  now: () => number = Date.now,
  maxSize = MAX_SIZE,
): (translated: TranslatedRequest, cacheSplit: number | undefined) => Recalled {
  /** Least recently used first. */
  const replies = new Map<string, Kept>();
  let size = 0;
  const drop = (id: string): void => {
    size -= replies.get(id)?.size ?? 0;
    replies.delete(id);
  };

  return ({ claudeModel, tools, systemPrompt, history, livePrompt, params }, cacheSplit) => {
    for (const [id, kept] of replies) if (now() - kept.usedAt > KEEP_MS) drop(id);

    // The split decides how many blocks the system prompt has. The effort is also in a message.
    let before = hash(claudeModel, tools ?? [], systemPrompt, cacheSplit ?? null, params.effort);
    const usable: { id: string; item: Step; kept: Kept; blocks: ReplyBlock[] }[] = [];
    for (const item of inRequestOrder(history, livePrompt)) {
      if (isStep(item)) {
        const id = item.toolCalls[0]!.id;
        const kept = replies.get(id);
        const blocks = kept?.before === before ? blocksFor(item, kept.blocks) : null;
        if (kept && blocks) usable.push({ id, item, kept, blocks });
      }
      before = hash(before, item);
    }

    // The API wants an unbroken run: the oldest may be missing, but none in between.
    let first = Math.max(usable.length - 1, 0);
    while (first > 0 && usable[first]!.kept.previous === usable[first - 1]!.id) first--;
    const run = usable.slice(first);
    for (const { id, kept } of run) {
      kept.usedAt = now();
      replies.delete(id);
      replies.set(id, kept);
    }

    return {
      thinking: new Map(run.map(({ item, blocks }) => [item, blocks])),
      remember: (blocks) => {
        const id = idOf(blocks);
        if (id === null || !blocks.some(isThinking)) return;
        drop(id);
        const kept: Kept = { before, previous: run.at(-1)?.id ?? null, blocks, size: JSON.stringify(blocks).length, usedAt: now() };
        replies.set(id, kept);
        size += kept.size;
        for (const oldest of replies.keys()) {
          if (size <= maxSize) break;
          drop(oldest);
        }
      },
    };
  };
}
