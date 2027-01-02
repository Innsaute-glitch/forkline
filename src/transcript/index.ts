// Transcript entries for a chat rebuilt from the client's request.
import type { SessionStoreEntry } from '@anthropic-ai/claude-agent-sdk';
import type { ChatItem, HistoryItem, MessageContent, ReplyBlock } from '../types.js';

export interface EntryContext {
  sessionId: string;
  /** Model named on synthesized assistant entries. */
  model: string;
  newUuid: () => string;
  /** ISO 8601 timestamp. */
  now: () => string;
}

/** Anthropic content block, as written in a transcript or a streamed user message. */
export type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; source: { type: 'base64'; media_type: ImageMediaType; data: string } };

const DATA_URL = /^data:([^;,]+);base64,(.*)$/s;

/** OpenAI content parts to Anthropic blocks. A string stays a string. Programmer error on a bad image URL. */
export function toContent(content: MessageContent): string | ContentBlock[] {
  if (typeof content === 'string') return content;
  return content.map((part): ContentBlock => {
    if (part.type === 'text') return { type: 'text', text: part.text };
    const match = DATA_URL.exec(part.image_url.url);
    if (!match) throw new Error('image_url is not a base64 data URL; the translator should have rejected it');
    return { type: 'image', source: { type: 'base64', media_type: match[1] as ImageMediaType, data: match[2] as string } };
  });
}

/** Assistant history is text: a string, or text parts joined (the translator already joined arrays). */
function assistantText(content: MessageContent): string {
  if (typeof content === 'string') return content;
  return content.map((part) => (part.type === 'text' ? part.text : '')).join('');
}

/**
 * Turns history into chained transcript entries. Pure given `ctx`. `thinking` has the full blocks of the
 * replies that get their thinking back.
 */
export function buildEntries(
  history: HistoryItem[],
  ctx: EntryContext,
  thinking: ReadonlyMap<HistoryItem, ReplyBlock[]> = new Map(),
): SessionStoreEntry[] {
  const entries: SessionStoreEntry[] = [];
  let parentUuid: string | null = null;
  /** Blocks of the open tool-result entry: results of one reply share one user message. */
  let results: Record<string, unknown>[] | null = null;
  for (const item of history) {
    if (item.role === 'tool') {
      const block = { type: 'tool_result', tool_use_id: item.toolCallId, content: item.content };
      if (results) {
        results.push(block);
        continue;
      }
      results = [block];
    } else {
      results = null;
    }
    const uuid = ctx.newUuid();
    const timestamp = ctx.now();
    const base = { parentUuid, uuid, timestamp, sessionId: ctx.sessionId };
    if (item.role === 'tool') {
      entries.push({ ...base, type: 'user', message: { role: 'user', content: results } });
    } else if (item.role === 'user') {
      entries.push({ ...base, type: 'user', message: { role: 'user', content: toContent(item.content) } });
    } else if (item.role === 'assistant') {
      const text = { type: 'text', text: assistantText(item.content) };
      const calls = (item.toolCalls ?? []).map((call) => ({ type: 'tool_use', ...call }));
      const whole = thinking.get(item)?.map((block) => (block.type === 'tool_use' ? calls.find((call) => call.id === block.id)! : block));
      entries.push({
        ...base,
        type: 'assistant',
        message: {
          id: `msg_${uuid.replaceAll('-', '')}`,
          type: 'message',
          role: 'assistant',
          model: ctx.model,
          // The API refuses a blank text block, and a reply that only calls tools has none.
          content: whole ?? (calls.length > 0 && text.text.trim() === '' ? calls : [text, ...calls]),
          stop_reason: calls.length > 0 ? 'tool_use' : 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 0, output_tokens: 0 },
        },
      });
    } else {
      // A system message inside the conversation becomes a real system message in the request.
      entries.push({
        ...base,
        type: 'attachment',
        attachment: { type: 'session_context', context: {} },
        rendered: [{ content: assistantText(item.content) }],
        renderedRole: 'system',
      });
    }
    parentUuid = uuid;
  }
  return entries;
}

/**
 * Case E: the live message as the last, unanswered transcript entry. Claude Code runs it as the
 * turn (with `CLAUDE_CODE_RESUME_INTERRUPTED_TURN`), so no prompt is sent. The two `queueSkip...`
 * fields are what Claude Code stores for a prompt sent with `verbatimPrompts`: without them `/help`
 * is answered locally and `/init` is replaced. The timestamp must be now: Claude Code can ignore an
 * old interrupted turn. Pure given `ctx`.
 */
export function buildLiveEntry(
  parentUuid: string | null,
  livePrompt: ChatItem & { role: 'user' },
  ctx: EntryContext,
): SessionStoreEntry {
  return {
    parentUuid,
    uuid: ctx.newUuid(),
    timestamp: ctx.now(),
    sessionId: ctx.sessionId,
    type: 'user',
    message: { role: 'user', content: toContent(livePrompt.content) },
    queueSkipSlashCommands: true,
    queueSkipAttachments: true,
  };
}
