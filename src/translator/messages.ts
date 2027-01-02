import { ADJUSTMENT, CACHE_MARKER, TOOL_RESULTS_NOTE } from '../constants.js';
import { bridgeError } from '../errors.js';
import type { BridgeErrorInfo, ChatItem, HistoryItem, MessageContent, OpenAIContentPart, ToolCall } from '../types.js';
import { normalizeToolCalls, pairingProblem } from './tools.js';

export type Result<T> = { ok: true; value: T } | { ok: false; error: BridgeErrorInfo };

const fail = (message: string): { ok: false; error: BridgeErrorInfo } => ({
  ok: false,
  error: bridgeError('invalid-request', message),
});

const IMAGE_DATA_URL = /^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;
/** `image/jpg` is not a media type the API knows: such an image goes on as `image/jpeg`. */
const JPG_LABEL = /^data:image\/jpg;/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

interface NormalizedMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: MessageContent;
  /** User messages: no non-whitespace text and no image. Assistant messages: no text and no tool call. */
  blank: boolean;
  /** What was dropped or changed in this message, as adjustment names. */
  ignored: string[];
  /** Assistant messages only: carries reasoning_content or reasoning_details. */
  hasReasoning: boolean;
  /** Assistant messages only, when there are any. */
  toolCalls?: ToolCall[];
  /** Tool messages only: the call this answers. */
  toolCallId?: string;
}

/** Text of a system or assistant message. Image parts are not allowed there. */
function normalizeTextContent(
  content: unknown,
  role: string,
  index: number,
): Result<string> {
  if (content === undefined || content === null) return { ok: true, value: '' };
  if (typeof content === 'string') return { ok: true, value: content };
  if (!Array.isArray(content)) return fail(`messages[${index}].content must be a string or an array`);
  let text = '';
  for (const part of content) {
    if (!isRecord(part)) return fail(`messages[${index}].content has a part that is not an object`);
    if (part.type === 'image_url') {
      return fail(`images are only allowed in user messages (messages[${index}] is ${role})`);
    }
    if (part.type !== 'text' || typeof part.text !== 'string') {
      return fail(`messages[${index}].content has an unsupported part`);
    }
    text += part.text;
  }
  return { ok: true, value: text };
}

/** Content of a user message, exactly as sent, plus whether it is blank. */
function normalizeUserContent(
  content: unknown,
  index: number,
): Result<{ content: MessageContent; blank: boolean; detail: boolean; relabelled: boolean }> {
  if (content === undefined || content === null) {
    return { ok: true, value: { content: '', blank: true, detail: false, relabelled: false } };
  }
  if (typeof content === 'string') {
    return { ok: true, value: { content, blank: content.trim().length === 0, detail: false, relabelled: false } };
  }
  if (!Array.isArray(content)) return fail(`messages[${index}].content must be a string or an array`);
  let hasText = false;
  let hasImage = false;
  let detail = false;
  for (const part of content) {
    if (!isRecord(part)) return fail(`messages[${index}].content has a part that is not an object`);
    if (part.type === 'text' && typeof part.text === 'string') {
      if (part.text.trim().length > 0) hasText = true;
    } else if (part.type === 'image_url') {
      const image = part.image_url;
      const url = isRecord(image) ? image.url : undefined;
      if (typeof url !== 'string' || !IMAGE_DATA_URL.test(url)) {
        return fail(
          `messages[${index}] has an image that is not a base64 data: URL of png, jpeg, gif or webp; remote URLs are never fetched`,
        );
      }
      hasImage = true;
      const asked = (image as Record<string, unknown>).detail;
      if (asked !== undefined && asked !== null && asked !== 'auto') detail = true;
    } else {
      return fail(`messages[${index}].content has an unsupported part`);
    }
  }
  const parts = structuredClone(content) as OpenAIContentPart[];
  let relabelled = false;
  for (const part of parts) {
    if (part.type !== 'image_url' || !JPG_LABEL.test(part.image_url.url)) continue;
    part.image_url.url = part.image_url.url.replace(JPG_LABEL, 'data:image/jpeg;');
    relabelled = true;
  }
  return { ok: true, value: { content: parts, blank: !hasText && !hasImage, detail, relabelled } };
}

function normalizeMessage(raw: unknown, index: number, tools: boolean): Result<NormalizedMessage> {
  if (!isRecord(raw)) return fail(`messages[${index}] must be an object`);
  const role = raw.role;
  const ignored = raw.name === undefined || raw.name === null ? [] : [ADJUSTMENT.messageNameIgnored as string];
  if (tools && role === 'tool') {
    if (typeof raw.tool_call_id !== 'string') return fail(`messages[${index}] is a tool result with no tool_call_id`);
    const text = normalizeTextContent(raw.content, role, index);
    if (!text.ok) return text;
    return { ok: true, value: { role, content: text.value, blank: false, ignored, hasReasoning: false, toolCallId: raw.tool_call_id } };
  }
  if (role !== 'system' && role !== 'user' && role !== 'assistant') {
    return fail(
      `messages[${index}] has unsupported role ${typeof role === 'string' ? `"${role}"` : '(not a string)'}; only system, user and assistant are accepted`,
    );
  }
  const toolCalls = raw.tool_calls;
  let calls: ToolCall[] | undefined;
  if (toolCalls !== undefined && toolCalls !== null && !(Array.isArray(toolCalls) && toolCalls.length === 0)) {
    if (!tools) return fail(`messages[${index}] has tool_calls; tools are not supported`);
    if (role !== 'assistant' || !Array.isArray(toolCalls)) {
      return fail(`messages[${index}] has tool_calls; only an array on an assistant message is accepted`);
    }
    const normalized = normalizeToolCalls(toolCalls, index);
    if (!normalized.ok) return normalized;
    calls = normalized.value;
  }
  if (role === 'user') {
    const user = normalizeUserContent(raw.content, index);
    if (!user.ok) return user;
    const { content, blank, detail, relabelled } = user.value;
    if (detail) ignored.push(ADJUSTMENT.imageDetailIgnored);
    if (relabelled) ignored.push(ADJUSTMENT.imageTypeCorrected);
    return { ok: true, value: { role, content, blank, ignored, hasReasoning: false } };
  }
  const text = normalizeTextContent(raw.content, role, index);
  if (!text.ok) return text;
  const hasReasoning =
    role === 'assistant' &&
    ((raw.reasoning_content !== undefined && raw.reasoning_content !== null) ||
      (raw.reasoning_details !== undefined && raw.reasoning_details !== null));
  const blank = role === 'assistant' && !calls && text.value.trim().length === 0;
  return { ok: true, value: { role, content: text.value, blank, ignored, hasReasoning, ...(calls ? { toolCalls: calls } : {}) } };
}

/** A history system entry of spaces only makes the API return 400. An empty one is fine. */
const isWhitespaceSystem = (message: NormalizedMessage): boolean =>
  message.role === 'system' &&
  typeof message.content === 'string' &&
  message.content.length > 0 &&
  message.content.trim().length === 0;

export interface SplitMessages {
  /** Leading system texts, in order (the header is added by the caller). */
  systemTexts: string[];
  history: HistoryItem[];
  livePrompt: ChatItem & { role: 'user' };
  adjustments: string[];
  /**
   * The client's cache markers, which are taken out: how many leading system texts stand before each,
   * or null for one that is not among them.
   */
  cacheMarkers: (number | null)[];
}

const isCacheMarker = (message: NormalizedMessage): boolean =>
  message.role === 'system' && typeof message.content === 'string' && message.content.trim() === CACHE_MARKER;

/**
 * Validates and splits `messages` into system prompt, history and live prompt. `firstMessage` is
 * the config value; it decides where a lone system entry lands. `tools` allows tool calls and
 * results in the history.
 */
export function splitMessages(raw: unknown, firstMessage: 'seeded' | 'plain', tools = false): Result<SplitMessages> {
  if (!Array.isArray(raw) || raw.length === 0) return fail('messages must be a non-empty array');

  const messages: NormalizedMessage[] = [];
  const cacheMarkers: (number | null)[] = [];
  for (let i = 0; i < raw.length; i++) {
    const normalized = normalizeMessage(raw[i], i, tools);
    if (!normalized.ok) return normalized;
    // Never text for the model, wherever it stands, so nothing below sees it.
    if (isCacheMarker(normalized.value)) {
      cacheMarkers.push(messages.every((message) => message.role === 'system') ? messages.length : null);
    } else {
      messages.push(normalized.value);
    }
  }
  const unpaired = pairingProblem(messages);
  if (unpaired) return fail(unpaired);

  let firstNonSystem = 0;
  while (firstNonSystem < messages.length && messages[firstNonSystem]!.role === 'system') {
    firstNonSystem++;
  }

  // A client's Continue action ends on the reply to continue, then a system nudge. A resumed turn
  // must end on a user message, so the last system message becomes the live prompt.
  const lastIndex = messages.length - 1;
  let lastNonSystem = lastIndex;
  while (lastNonSystem >= firstNonSystem && messages[lastNonSystem]!.role === 'system') lastNonSystem--;
  const continuing =
    lastNonSystem >= firstNonSystem &&
    lastNonSystem < lastIndex &&
    messages[lastNonSystem]!.role === 'assistant';

  // Ending on tool results: all of it is history, and the live message is Forkline's note.
  const endsOnToolResults = messages[lastNonSystem]?.role === 'tool';

  let liveIndex = continuing ? lastIndex : endsOnToolResults ? messages.length : -1;
  for (let i = lastIndex; liveIndex === -1 && i >= firstNonSystem; i--) {
    if (messages[i]!.role === 'user') {
      liveIndex = i;
      break;
    }
  }
  if (liveIndex === -1) {
    return fail('messages must contain a user message after the system messages');
  }
  const trailing = messages.slice(liveIndex + 1);
  if (trailing.some((message) => message.role !== 'system')) {
    return fail('only system messages may come after the last user message (assistant prefill is not supported)');
  }
  const live: NormalizedMessage = messages[liveIndex] ?? { role: 'user', content: TOOL_RESULTS_NOTE, blank: false, ignored: [], hasReasoning: false };
  if (live.blank) return fail('the last user message is blank');
  if (continuing && (live.content as string).trim().length === 0) {
    return fail('the system message after the last assistant message is blank');
  }

  const adjustments = new Set<string>(messages.flatMap((message) => message.ignored));
  if (continuing) adjustments.add(ADJUSTMENT.continueNudgeAsUser);
  if (endsOnToolResults) adjustments.add(ADJUSTMENT.toolResultsNoteAdded);
  const history: HistoryItem[] = [];
  for (const message of messages.slice(firstNonSystem, liveIndex)) {
    if (message.role === 'user' && message.blank) {
      adjustments.add(ADJUSTMENT.blankUserDropped);
      continue;
    }
    if (isWhitespaceSystem(message)) {
      adjustments.add(ADJUSTMENT.blankSystemDropped);
      continue;
    }
    if (message.hasReasoning) adjustments.add(ADJUSTMENT.reasoningReplayIgnored);
    // Claude Code would replace it with a made-up reply.
    if (message.role === 'assistant' && message.blank) {
      adjustments.add(ADJUSTMENT.blankAssistantDropped);
      continue;
    }
    if (message.role === 'tool') {
      history.push({ role: 'tool', toolCallId: message.toolCallId!, content: message.content as string });
    } else {
      history.push({ role: message.role, content: message.content, ...(message.toolCalls ? { toolCalls: message.toolCalls } : {}) });
    }
  }
  // In the request a system message can only follow a user message. One directly before a user
  // message lands after it. Trailing ones are excluded: they land where the client put them, and so
  // do those after closing tool results.
  const afterHistory = endsOnToolResults ? 'tool' : 'user';
  const shifted = history.some(
    (item, index) => item.role === 'system' && (history[index + 1]?.role ?? afterHistory) === 'user',
  );
  if (shifted) adjustments.add(ADJUSTMENT.systemPositionChanged);
  if (trailing.length > 0) {
    adjustments.add(ADJUSTMENT.trailingSystemMoved);
    for (const message of trailing) {
      if (isWhitespaceSystem(message)) adjustments.add(ADJUSTMENT.blankSystemDropped);
      else history.push({ role: 'system', content: message.content });
    }
  }

  // With no user message before it, Claude Code wraps a system entry as a user message and adds a
  // made-up assistant turn. Not when it is all the history there is and the live message is stored
  // after it (firstMessage "seeded"): then it lands right after the live message.
  const landsAfterLive = firstMessage === 'seeded' && !history.some((item) => item.role !== 'system');
  if (history[0]?.role === 'system' && !landsAfterLive) adjustments.add(ADJUSTMENT.systemPositionChanged);

  // An earlier step ended on tool results too, so the model had the note there. It stays: without it each
  // step changes the message before it, which costs the cache and makes the thinking after it invalid.
  const withNotes: HistoryItem[] = [];
  let results = false;
  for (const item of history) {
    if (results && item.role === 'assistant') {
      withNotes.push({ role: 'user', content: TOOL_RESULTS_NOTE });
      adjustments.add(ADJUSTMENT.toolResultsNoteAdded);
    }
    if (item.role !== 'system') results = item.role === 'tool';
    withNotes.push(item);
  }

  return {
    ok: true,
    value: {
      systemTexts: messages.slice(0, firstNonSystem).map((message) => message.content as string),
      history: withNotes,
      livePrompt: { role: 'user', content: live.content },
      adjustments: [...adjustments],
      cacheMarkers,
    },
  };
}
