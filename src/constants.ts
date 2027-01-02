// Single source for names and fixed text. Never hard-code these elsewhere.

export const ADJUSTMENT = {
  systemHeaderAdded: 'system-header-added',
  modelDefaulted: 'model-defaulted',
  toolsIgnored: 'tools-ignored',
  maxTokensCapped: 'max-tokens-capped',
  effortMapped: 'effort-mapped',
  trailingSystemMoved: 'trailing-system-moved',
  blankUserDropped: 'blank-user-dropped',
  blankSystemDropped: 'blank-system-dropped',
  blankAssistantDropped: 'blank-assistant-dropped',
  /** A message's `name`: Claude has no such field. */
  messageNameIgnored: 'message-name-ignored',
  /** An image's `detail`, unless it is "auto", which is what happens anyway. */
  imageDetailIgnored: 'image-detail-ignored',
  /** An image labelled `image/jpg` was sent on as `image/jpeg`, with the data unchanged. */
  imageTypeCorrected: 'image-type-corrected',
  environmentBlockReplaced: 'environment-block-replaced',
  systemPositionChanged: 'system-position-changed',
  continueNudgeAsUser: 'continue-nudge-as-user',
  reasoningReplayIgnored: 'reasoning-replay-ignored',
  /** The client's cache marker had no effect and was left out. */
  cacheMarkerIgnored: 'cache-marker-ignored',
  /** Claude Code sorts the tools and reorders root schema keys on every request that has any. */
  toolsNormalized: 'tools-normalized',
  toolStrictDropped: 'tool-strict-dropped',
  toolResultsNoteAdded: 'tool-results-note-added',
  /** `THINKING_SIGNAL` is sent when the model starts to think. */
  thinkingSignalAdded: 'thinking-signal-added',
  /** The model's own thinking was put back on earlier replies that call tools. */
  thinkingRestored: 'thinking-restored',
} as const;

/** Adjustment name for a request field Forkline accepts but cannot apply. */
export const ignoredField = (field: string): string => `${field}-ignored`;

/** Adjustments that stay allowed when config `adjustments` is "reject". */
export const REJECT_EXEMPT: readonly string[] = [
  ADJUSTMENT.systemHeaderAdded,
  ADJUSTMENT.environmentBlockReplaced,
  ADJUSTMENT.toolsNormalized,
  ADJUSTMENT.toolResultsNoteAdded,
];

export const ADJUSTMENT_HEADER = 'X-Forkline-Adjustments';

/**
 * Top-level request fields the translator handles itself. Any other field
 * becomes `<field>-ignored`, so nothing is ever dropped silently (D2).
 */
export const HANDLED_FIELDS: readonly string[] = [
  'model',
  'messages',
  'stream',
  'stream_options',
  'n',
  'response_format',
  'tools',
  'tool_choice',
  'max_tokens',
  'max_completion_tokens',
  'stop',
  'reasoning_effort',
];

export const DEFAULT_SYSTEM_HEADER =
  "That's just a small note, not a role. This is a plain conversation with no tools or files, and any automatic environment or account details can be ignored. Follow the rest of this system prompt as written.";

/** Used instead of DEFAULT_SYSTEM_HEADER on a request with tools. A custom `systemHeader` is kept. */
export const TOOLS_SYSTEM_HEADER =
  "That's just a small note, not a role. The only tools here are the ones provided with this conversation, and any automatic environment or account details can be ignored. Follow the rest of this system prompt as written.";

/**
 * The live message of a request that ends on tool results. Claude Code always puts some text there,
 * and it must be visible: with a zero-width character Haiku called the message blank in 12 of 20 replies.
 */
export const TOOL_RESULTS_NOTE = '[End of tool results]';

/**
 * A zero-width space, sent as the first piece of reasoning when a thinking block opens. Opus 5.6 sends
 * its thinking in one piece at the end, so without it a client shows nothing and "Thought for 0s".
 */
export const THINKING_SIGNAL = '\u200b';

/** Claude Code cuts a tool description above this many UTF-16 units. */
export const MAX_TOOL_DESCRIPTION = 4096;

export const SSE_DONE = 'data: [DONE]\n\n';

/** Environment variable names Forkline itself reads. */
export const ENV = {
  configPath: 'FORKLINE_CONFIG',
  apiKey: 'FORKLINE_API_KEY',
  claudeToken: 'FORKLINE_CLAUDE_TOKEN',
} as const;

/** Environment variable names Claude Code reads. */
export const CLAUDE_ENV = {
  oauthToken: 'CLAUDE_CODE_OAUTH_TOKEN',
  configDir: 'CLAUDE_CONFIG_DIR',
  disableAutoUpdater: 'DISABLE_AUTOUPDATER',
  disableAttachments: 'CLAUDE_CODE_DISABLE_ATTACHMENTS',
  claudeAiMcp: 'ENABLE_CLAUDEAI_MCP_SERVERS',
  disableCompact: 'DISABLE_COMPACT',
  maxOutputTokens: 'CLAUDE_CODE_MAX_OUTPUT_TOKENS',
  /** No switch to another model after a refusal: Forkline never accepts one. */
  disableRefusalFallback: 'CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK',
  /** No second request to the same model after a refusal. */
  disableRefusalRetry: 'CLAUDE_CODE_DISABLE_REFUSAL_RETRY',
  /** No session-title side requests on a first message. */
  disableTerminalTitle: 'CLAUDE_CODE_DISABLE_TERMINAL_TITLE',
  /** No environment and model text added to the chat. Not in Claude Code's docs: check 14 guards it. */
  disableEnvironmentInfo: 'CLAUDE_CODE_DISABLE_ENVIRONMENT_INFO',
  /** No date added to the chat. Not in Claude Code's docs: check 14 guards it. */
  disableCurrentDate: 'CLAUDE_CODE_DISABLE_CURRENT_DATE',
  /** No transcript written, and no `[Image: source: ...]` line beside an image. */
  skipPromptHistory: 'CLAUDE_CODE_SKIP_PROMPT_HISTORY',
  /** Where Claude Code puts its own temp files. */
  tmpDir: 'CLAUDE_CODE_TMPDIR',
  /** Case E: Claude Code runs the stored, unanswered last user entry as the turn. */
  resumeInterruptedTurn: 'CLAUDE_CODE_RESUME_INTERRUPTED_TURN',
  /** No telemetry, feature-flag or start-up side requests: they cost about 1.4 s per reply. */
  disableNonessentialTraffic: 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  /** No second, non-streaming request when a stream fails: Forkline could not read its reply. */
  disableNonstreamingFallback: 'CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK',
  /** Lifetime of the cache point in the messages alone. Not in Claude Code's docs: check 25 guards it. */
  messagesCacheTtl: 'CLAUDE_CODE_MESSAGES_PROMPT_CACHE_TTL',
  /** The client name Claude Code sends with each request. Unset, the SDK sets `sdk-ts`. */
  entrypoint: 'CLAUDE_CODE_ENTRYPOINT',
  /** Keeps the client's tool names as sent, without an `mcp__client__` prefix. */
  mcpNoPrefix: 'CLAUDE_AGENT_SDK_MCP_NO_PREFIX',
} as const;

/** Forkline's own entrypoint label, sent only when started with `START_FLAGS.ownLabel`. */
export const OWN_ENTRYPOINT_LABEL = 'forkline';

/** The chat's cache lifetime with `START_FLAGS.shortHistoryCache`: a write costs 1.25 times the input price instead of 2. */
export const SHORT_HISTORY_TTL = '5m';

/** Command-line flags `main.ts` accepts. Any other argument stops startup. */
export const START_FLAGS = {
  ownLabel: '--own-label',
  manualDynamicCache: '--manual-dynamic-cache',
  shortHistoryCache: '--short-history-cache',
  keepAllThinking: '--keep-all-thinking',
} as const;

/**
 * A system text of its own that splits the system prompt for caching: Claude Code removes it and
 * caches what stands before it separately. Must equal the SDK's SYSTEM_PROMPT_DYNAMIC_BOUNDARY.
 */
export const CACHE_MARKER = '__SYSTEM_PROMPT_DYNAMIC_BOUNDARY__';

/** Copied from the parent process into the Claude Code environment when present. */
export const PASSTHROUGH_ENV: readonly string[] = ['PATH', 'HOME', 'LANG', 'TZ'];

export const DEFAULT_CONFIG_PATH = 'config/forkline.dev.json';

/**
 * `maxBudgetUsd` for every run with `outputLimit: "stop"`. Any response exceeds it, so Claude Code
 * ends the run after the first response, before it can send an output-limit continuation. The run
 * then ends as `error_max_budget_usd`, which the outcome mapping reads as a normal ending.
 */
export const REPLY_BUDGET_USD = 1e-9;

/** Pinned engine, shown on /health. Must match package.json. */
export const SDK_VERSION = '0.3.354';
