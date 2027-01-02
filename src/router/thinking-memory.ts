// Puts the model's thinking back between tool steps. Clients do not return it in a form the API accepts,
// so without this the model makes a plan, calls a tool, and sees only the call on the next step.
// The thinking is kept in memory only, and only for replies that call tools, or with the start flag
// `--keep-all-thinking` for every reply of a chat that has tools. Each block is signed for
// exactly what stood before it, so it goes back only when that is unchanged: after an edit, a changed
// system prompt or a note that moved, it is left out. If the API refuses a block all the same, Claude
// Code sends the request once more without any thinking.
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { ChatItem, HistoryItem, MessageContent, ReplyBlock, ThinkingBlock, TranslatedRequest } from '../types.js';
import type { Split } from './cache-split.js';
import { inRequestOrder } from './first-change.js';

const KEEP_MS = 24 * 60 * 60 * 1000;
/** Characters of thinking, signatures included. The oldest go first. */
const MAX_SIZE = 20_000_000;

interface Kept {
  /** Its own, also when another chat got the same reply in the same place. */
  key: string;
  /** Hash of everything the model had before this reply. */
  before: string;
  /** Key of the reply whose thinking was the last one in that request, or null for none. */
  previous: string | null;
  /** How that request's system prompt was split: the thinking is signed for its blocks. */
  split: number | undefined;
  blocks: ReplyBlock[];
  size: number;
  usedAt: number;
}

export interface Recalled {
  /** What to put in the assistant messages that get their thinking back. */
  thinking: ReadonlyMap<HistoryItem, ReplyBlock[]>;
  /** The split this thinking needs. Absent when there is none to put back. */
  split?: Split;
  /** Call with the finished reply to this request, and the split it was sent with. */
  remember: (blocks: ReplyBlock[], split: number | undefined) => void;
}

const isThinking = (block: ReplyBlock): block is ThinkingBlock => block.type === 'thinking' || block.type === 'redacted_thinking';
const hash = (...parts: unknown[]): string => createHash('sha256').update(JSON.stringify(parts)).digest('base64');

/** A reply is known by its first tool call, as the API gives every call an id of its own, or else by what it says and where. */
const idOf = (call: string | undefined, text: string, before: string): string | null =>
  call ?? (text.trim() === '' ? null : hash(before, text.trim()));

const textOf = (content: MessageContent | ReplyBlock[]): string =>
  typeof content === 'string' ? content : content.map((part) => (part.type === 'text' ? part.text : '')).join('');

/** The arguments as the model wrote them, or undefined when they are not JSON: a client may have repaired them. */
function parsed(json: string): unknown {
  try {
    return JSON.parse(json || '{}');
  } catch {
    return undefined;
  }
}

/** The reply's blocks for this message, or null when the client sent something else than the model said. */
function blocksFor(item: ChatItem, blocks: ReplyBlock[]): ReplyBlock[] | null {
  const calls = blocks.filter((block) => block.type === 'tool_use');
  const sentCalls = item.toolCalls ?? [];
  const sameCalls =
    calls.length === sentCalls.length &&
    calls.every((call, index) => {
      const { id, name, input } = sentCalls[index]!;
      return call.id === id && call.name === name && isDeepStrictEqual(parsed(call.json), input);
    });
  if (!sameCalls) return null;

  const said = textOf(blocks);
  const sent = textOf(item.content);
  // The API refuses a blank text block.
  if (said === sent) return blocks.filter((block) => block.type !== 'text' || block.text.trim() !== '');
  // Clients may trim a reply. That only matters to thinking that comes after the text.
  const first = blocks.findIndex((block) => !isThinking(block));
  if (said.trim() !== sent.trim() || blocks.slice(first).some(isThinking)) return null;
  return [...blocks.slice(0, first), ...(sent.trim() === '' ? [] : [{ type: 'text' as const, text: sent }]), ...calls];
}

export interface MemoryOptions {
  now?: () => number;
  maxSize?: number;
  /** In a chat with tools, also keep the thinking of replies that call none. */
  allReplies?: boolean;
}

/** `onlySplit`: the split is fixed, so only thinking made with that one can go back. */
export function createThinkingMemory({ now = Date.now, maxSize = MAX_SIZE, allReplies = false }: MemoryOptions = {}): (
  translated: TranslatedRequest,
  onlySplit?: Split,
) => Recalled {
  /** Least recently used first. */
  const replies = new Map<string, Kept>();
  let size = 0;
  const drop = (id: string): void => {
    size -= replies.get(id)?.size ?? 0;
    replies.delete(id);
  };
  const use = (id: string, kept: Kept): void => {
    kept.usedAt = now();
    replies.delete(id);
    replies.set(id, kept);
  };

  return ({ claudeModel, tools, systemPrompt, history, livePrompt, params }, onlySplit) => {
    for (const [id, kept] of replies) if (now() - kept.usedAt > KEEP_MS) drop(id);

    // The effort is in the request's messages too.
    let before = hash(claudeModel, tools ?? [], systemPrompt, params.effort);
    const everyReply = allReplies && tools !== undefined && tools.length > 0;
    const usable: { id: string; item: ChatItem; kept: Kept; blocks: ReplyBlock[] }[] = [];
    for (const item of inRequestOrder(history, livePrompt)) {
      if (item.role === 'assistant' && (item.toolCalls?.length || everyReply)) {
        const id = idOf(item.toolCalls?.[0]?.id, textOf(item.content), before);
        const kept = id === null ? undefined : replies.get(id);
        const fits = kept?.before === before && (!onlySplit || kept.split === onlySplit.at);
        const blocks = fits ? blocksFor(item, kept.blocks) : null;
        if (id !== null && kept && blocks) usable.push({ id, item, kept, blocks });
      }
      before = hash(before, item);
    }

    // The API wants an unbroken run: the oldest may be missing, but none in between. The request has one split.
    let first = Math.max(usable.length - 1, 0);
    while (first > 0 && usable[first]!.kept.previous === usable[first - 1]!.kept.key && usable[first]!.kept.split === usable[first - 1]!.kept.split) first--;
    const run = usable.slice(first);
    for (const { id, kept } of run) use(id, kept);

    return {
      thinking: new Map(run.map(({ item, blocks }) => [item, blocks])),
      ...(run.length > 0 ? { split: { at: run[0]!.kept.split } } : {}),
      remember: (blocks, split) => {
        const call = blocks.find((block) => block.type === 'tool_use')?.id;
        if (call === undefined && !everyReply) return;
        const id = idOf(call, textOf(blocks), before);
        if (id === null || !blocks.some(isThinking)) return;
        const previous = run.at(-1)?.kept.key ?? null;
        const old = replies.get(id);
        // Another chat got the same reply to the same messages. Its thinking fits here as well, and that chat
        // may have steps that were signed after it.
        if (old && old.before === before && old.previous === previous && old.split === split) {
          use(id, old);
          return;
        }
        drop(id);
        const kept: Kept = { key: randomUUID(), before, previous, split, blocks, size: JSON.stringify(blocks).length, usedAt: now() };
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
