// Transcript entries for rebuilt history (case D).
import type { SessionStoreEntry } from '@anthropic-ai/claude-agent-sdk';
import { INJECTED_TEXT_FILLER } from '../constants.js';
import type { ChatItem, HistoryItem, MessageContent } from '../types.js';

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

function systemText(content: MessageContent): string {
  return assistantText(content);
}

/** Turns history into chained transcript entries. Pure given `ctx`. */
export function buildEntries(history: HistoryItem[], ctx: EntryContext): SessionStoreEntry[] {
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
      entries.push({
        ...base,
        type: 'assistant',
        message: {
          id: `msg_${uuid.replaceAll('-', '')}`,
          type: 'message',
          role: 'assistant',
          model: ctx.model,
          // The API refuses a blank text block, and a reply that only calls tools has none.
          content: calls.length > 0 && text.text.trim() === '' ? calls : [text, ...calls],
          stop_reason: calls.length > 0 ? 'tool_use' : 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 0, output_tokens: 0 },
        },
      });
    } else {
      // A system message inside the conversation becomes a real system message in the request.
      // `session_context`, not `date`: a seeded `date` attachment makes Claude Code compare it with
      // today, then either announce a changed date or drop its own date line.
      entries.push({
        ...base,
        type: 'attachment',
        attachment: { type: 'session_context', context: {} },
        rendered: [{ content: systemText(item.content) }],
        renderedRole: 'system',
      });
    }
    parentUuid = uuid;
  }
  return entries;
}

/**
 * Claude Code's temp folder for sessions run in `workDir`: `/tmp/claude-<uid>/<workDir with every
 * non-alphanumeric as '-'>`. The subprocess gets no TMPDIR, so the root is always `/tmp`. Null
 * where there is no uid (not POSIX). Under a non-SDK entrypoint label it makes an empty
 * `<sessionId>/scratchpad` folder here for each session id it uses, and names it in its environment.
 */
export function claudeTempProjectDir(workDir: string, uid: number | null = process.getuid?.() ?? null): string | null {
  if (uid === null) return null;
  return `/tmp/claude-${uid}/${workDir.replace(/[^a-zA-Z0-9]/g, '-')}`;
}

/** The scratchpad path Claude Code reports for one session. If this stops matching, check 19 fails. */
export function scratchpadPath(workDir: string, sessionId: string, uid: number | null = process.getuid?.() ?? null): string | null {
  const dir = claudeTempProjectDir(workDir, uid);
  return dir === null ? null : `${dir}/${sessionId}/scratchpad`;
}

/** Claude Code shortens longer folder names in a way Forkline does not reproduce. */
const MAX_PROJECT_NAME = 200;

/** Why the own label can't keep its promise on this machine, or null when it can. */
export function ownLabelProblem(workDir: string, uid: number | null = process.getuid?.() ?? null): string | null {
  if (uid === null) return 'no user id on this system, so the scratchpad path cannot be seeded';
  if (workDir.length > MAX_PROJECT_NAME) {
    return `the work folder path is over ${MAX_PROJECT_NAME} characters, so the scratchpad path cannot be seeded`;
  }
  return null;
}

/** What Claude Code would report itself. It compares these exactly before skipping its own text. */
export interface SeedFacts {
  workDir: string;
  platform: string;
  shell: string;
  osVersion: string;
  /** Local date, YYYY-MM-DD. */
  today: string;
  /** Null leaves Claude Code's model line in the request. */
  identity: { modelId: string; marketingName: string; knowledgeCutoff: string } | null;
  /**
   * The scratchpad path Claude Code reports under a custom entrypoint label. Seeded so it does not
   * send it as an `# Environment update`. Null leaves the snapshot without the key, as before.
   */
  scratchpadDirectory: string | null;
}

/**
 * Entries that make Claude Code treat its environment, model and date text as already sent, with
 * filler rendered in its place. Goes after the history, chained from `parentUuid`.
 */
export function buildSeedEntries(
  parentUuid: string | null,
  facts: SeedFacts,
  ctx: EntryContext,
): SessionStoreEntry[] {
  const attachments: Record<string, unknown>[] = [
    {
      type: 'environment',
      snapshot: {
        workingDirectory: facts.workDir,
        isWorktree: false,
        isGitRepo: false,
        additionalWorkingDirectories: [],
        platform: facts.platform,
        shell: facts.shell,
        osVersion: facts.osVersion,
        // Claude Code's own tools are always off, and it reports this even with client tools. Without
        // it, Claude Code 2.1.354 sends "You have no tools..." as an `# Environment update`.
        hasNoTools: true,
        ...(facts.scratchpadDirectory === null ? {} : { scratchpadDirectory: facts.scratchpadDirectory }),
      },
    },
  ];
  if (facts.identity) attachments.push({ type: 'model', identity: facts.identity });
  attachments.push({ type: 'date', date: facts.today });

  const entries: SessionStoreEntry[] = [];
  let parent = parentUuid;
  for (const attachment of attachments) {
    const uuid = ctx.newUuid();
    entries.push({
      parentUuid: parent,
      uuid,
      timestamp: ctx.now(),
      sessionId: ctx.sessionId,
      type: 'attachment',
      attachment,
      rendered: [{ content: INJECTED_TEXT_FILLER }],
      renderedRole: 'system',
    });
    parent = uuid;
  }
  return entries;
}

/**
 * Case E: the live message as the last, unanswered transcript entry. Claude Code runs it as the
 * turn (with `CLAUDE_CODE_RESUME_INTERRUPTED_TURN`), so no prompt is sent. The two `queueSkip...`
 * fields are what Claude Code stores for a prompt sent with `verbatimPrompts`: without them `/help`
 * is answered locally and `/init` is replaced. The timestamp must be now: Claude Code ignores an
 * interrupted prompt older than 6 hours. Pure given `ctx`.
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
