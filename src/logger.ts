import { pino, type Logger } from 'pino';

export type { Logger };

/** Fields of the single `request` log line written per chat call. Never message content. */
export interface RequestLogFields {
  requestId: string;
  route: string;
  model: string;
  stream: boolean;
  routeCase: string | null;
  /** How many leading system texts were cached on their own, or null for no split. */
  cacheSplit: number | null;
  /** Where the request first differs from the closest one of the last hour: a place, never content. */
  firstChange: string | null;
  /** How many earlier replies got their thinking back. */
  thinkingRestored: number;
  status: number;
  adjustments: string[];
  durationMs: number;
  firstByteMs: number | null;
  /** `output` is null when the reply was stopped, refused or broke after the model started and no final count came: the rest is what it read. */
  usage: { input: number; output: number | null; cacheRead: number; cacheWrite: number } | null;
  errorCode: string | null;
}

export function createLogger(level = 'info'): Logger {
  return pino({
    level,
    redact: {
      paths: [
        'authorization',
        'headers.authorization',
        'req.headers.authorization',
        'secrets',
        'config.secrets',
        'apiKey',
        'claudeToken',
      ],
      censor: '[redacted]',
    },
  });
}
