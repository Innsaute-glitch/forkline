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
  environmentBlockReplaced: 'environment-block-replaced',
  systemPositionChanged: 'system-position-changed',
  continueNudgeAsUser: 'continue-nudge-as-user',
  reasoningReplayIgnored: 'reasoning-replay-ignored',
} as const;

/** Adjustment name for a request field Forkline accepts but cannot apply. */
export const ignoredField = (field: string): string => `${field}-ignored`;

/** Adjustments that stay allowed when config `adjustments` is "reject". */
export const REJECT_EXEMPT: readonly string[] = [
  ADJUSTMENT.systemHeaderAdded,
  ADJUSTMENT.environmentBlockReplaced,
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

/**
 * Replaces Claude Code's injected environment, model and date text. Zero-width, because an empty
 * `rendered` falls back to the default text and whitespace-only text is a 400 from the API.
 */
export const INJECTED_TEXT_FILLER = '\u200b';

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
  /** Case E: Claude Code runs the seeded, unanswered last user entry as the turn. */
  resumeInterruptedTurn: 'CLAUDE_CODE_RESUME_INTERRUPTED_TURN',
  /** The client name Claude Code sends with each request. Unset, the SDK sets `sdk-ts`. */
  entrypoint: 'CLAUDE_CODE_ENTRYPOINT',
} as const;

/** Forkline's own entrypoint label, sent only when started with `START_FLAGS.ownLabel`. */
export const OWN_ENTRYPOINT_LABEL = 'forkline';

/** Command-line flags `main.ts` accepts. Any other argument stops startup. */
export const START_FLAGS = {
  ownLabel: '--own-label',
} as const;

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
export const SDK_VERSION = '0.3.346';
