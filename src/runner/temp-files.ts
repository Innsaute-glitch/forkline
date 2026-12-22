// Claude Code and the SDK write the chat to temp files while a run is going: the SDK unpacks a stored
// chat to a `claude-resume-*` folder and deletes it when the subprocess exits. A crash or a kill leaves
// it behind, in plain text. So all of it goes to a folder of Forkline's own, emptied at each start and stop.
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Config } from '../config.js';

export const privateTempDir = (config: Pick<Config, 'paths'>): string => join(config.paths.configDir, 'forkline-tmp');

/** For the end of the process: a run stopped by a shutdown has not cleaned up yet. */
export function removePrivateTempDir(config: Pick<Config, 'paths'>): void {
  // Retries: a stopped subprocess can still be writing there.
  rmSync(privateTempDir(config), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/**
 * Empties the folder and points this process's temp files at it, which is where the SDK looks.
 * Also removes transcripts an earlier version left in the config folder. Only safe while no run is
 * active, so only at startup, and each server needs a config folder of its own.
 */
export function usePrivateTempDir(config: Pick<Config, 'paths'>): void {
  const dir = privateTempDir(config);
  removePrivateTempDir(config);
  rmSync(join(config.paths.configDir, 'projects'), { recursive: true, force: true });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  process.env.TMPDIR = dir;
}
