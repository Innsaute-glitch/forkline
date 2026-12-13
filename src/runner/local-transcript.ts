// A new session (case A) leaves its transcript under <configDir>/projects, in plain text. Resumed
// sessions run from a temporary claude-resume-* folder, which the SDK removes once the subprocess
// exits, so it stays behind if Forkline dies first. Forkline keeps no chats, so these go too.
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Removes one session's local files. A missing folder or file is fine. */
export function removeLocalTranscript(configDir: string, sessionId: string): void {
  const projects = join(configDir, 'projects');
  let folders: string[];
  try {
    folders = readdirSync(projects);
  } catch {
    return;
  }
  for (const folder of folders) {
    rmSync(join(projects, folder, `${sessionId}.jsonl`), { force: true });
    rmSync(join(projects, folder, sessionId), { recursive: true, force: true });
  }
}

/** Removes every local transcript. Only safe while no run is active, so only at startup. */
export function removeAllLocalTranscripts(configDir: string): void {
  rmSync(join(configDir, 'projects'), { recursive: true, force: true });
}

/**
 * Removes resume folders left by this server's runs, and only those: other programs on the machine
 * use the same folder names. Only safe while no run is active, so only at startup.
 */
export function removeStaleResumeFolders(workDir: string, tempDir = tmpdir()): void {
  const project = workDir.replace(/[^a-zA-Z0-9]/g, '-');
  for (const name of readdirSync(tempDir)) {
    if (!name.startsWith('claude-resume-')) continue;
    const folder = join(tempDir, name);
    if (existsSync(join(folder, 'projects', project))) rmSync(folder, { recursive: true, force: true });
  }
}

/** True for `<id>/scratchpad` with nothing else in it: what Claude Code makes with tools off. */
function isEmptyScratchpadFolder(folder: string): boolean {
  const inside = readdirSync(folder);
  return inside.length === 1 && inside[0] === 'scratchpad' && readdirSync(join(folder, 'scratchpad')).length === 0;
}

/**
 * Removes the empty scratchpad folders Claude Code leaves under a non-SDK label (own label on), in
 * its temp folder for Forkline's workDir: `sessionId`'s at once, and any other at least
 * `olderThanMs` old. One of the two each run makes has an id Forkline never sees, so age decides:
 * with `olderThanMs` at the run deadline, no run still running can own it. Anything else is kept.
 */
export function removeScratchpadFolders(projectDir: string, olderThanMs: number, sessionId?: string, now = Date.now()): void {
  let names: string[];
  try {
    names = readdirSync(projectDir);
  } catch {
    return;
  }
  for (const name of names) {
    const folder = join(projectDir, name);
    try {
      if (!isEmptyScratchpadFolder(folder)) continue;
      if (name !== sessionId && now - statSync(folder).mtimeMs < olderThanMs) continue;
      rmSync(folder, { recursive: true, force: true });
    } catch {
      /* gone already, or not a folder: leave it */
    }
  }
}
