import { mkdirSync } from 'node:fs';
import { ConfigError, loadConfig, parseStartArgs } from './config.js';
import { OWN_ENTRYPOINT_LABEL } from './constants.js';
import { buildServer } from './http/server.js';
import { createLogger } from './logger.js';
import { createRouter } from './router/index.js';
import { run } from './runner/index.js';
import { removePrivateTempDir, usePrivateTempDir } from './runner/temp-files.js';

const log = createLogger();

let config;
try {
  config = { ...loadConfig(), ...parseStartArgs(process.argv.slice(2)) };
} catch (error) {
  // ConfigError lists every problem and never includes secret values.
  if (error instanceof ConfigError) {
    log.fatal(error.message);
    process.exit(1);
  }
  throw error;
}

// The Claude Code subprocess runs in workDir with configDir as its CLAUDE_CONFIG_DIR.
mkdirSync(config.paths.workDir, { recursive: true, mode: 0o700 });
mkdirSync(config.paths.configDir, { recursive: true, mode: 0o700 });
if (config.ownLabel) log.info({ entrypointLabel: OWN_ENTRYPOINT_LABEL }, 'own entrypoint label on');
if (config.manualDynamicCache) log.info('cache split: at the client\'s marker only');
if (config.shortHistoryCache) log.info('chat history is cached for 5 minutes');
if (config.keepAllThinking) log.info('thinking is kept for every reply in chats with tools');

const router = createRouter(config);
const app = buildServer({ config, log, router, run });

let stopping = false;
const shutdown = (signal: string) => {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'shutting down');
  app.close().then(
    () => process.exit(0),
    (error: unknown) => {
      log.error({ err: error }, 'shutdown failed');
      process.exit(1);
    },
  );
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

try {
  await app.listen({ host: config.listen.host, port: config.listen.port });
} catch (error) {
  log.fatal({ err: error }, 'cannot listen');
  process.exit(1);
}
// Only once the port is ours: a second start by mistake must not touch the folder of the server that
// is running. No request is handled before this, as nothing is awaited in between.
usePrivateTempDir(config);
process.on('exit', () => removePrivateTempDir(config));
log.info({ host: config.listen.host, port: config.listen.port }, 'listening');
