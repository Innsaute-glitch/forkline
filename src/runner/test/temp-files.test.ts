import { existsSync, mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { privateTempDir, usePrivateTempDir } from '../temp-files.js';

const before = process.env.TMPDIR;
afterEach(() => {
  if (before === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = before;
});

describe('usePrivateTempDir', () => {
  it('empties the folder whatever is in it, points temp files at it, and leaves the rest of the config folder', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'forkline-temp-test-'));
    const config = { paths: { workDir: '/unused', configDir } };
    const dir = privateTempDir(config);
    // What the SDK leaves after a crash, and a transcript from an earlier version.
    const left = join(dir, 'claude-resume-1', '.claude', 'claude-resume-2', 'projects', '-w');
    mkdirSync(left, { recursive: true });
    writeFileSync(join(left, 'chat.jsonl'), 'x');
    mkdirSync(join(configDir, 'projects', '-w'), { recursive: true });
    writeFileSync(join(configDir, 'settings.json'), '{}');

    usePrivateTempDir(config);
    expect(readdirSync(dir)).toEqual([]);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(tmpdir()).toBe(dir);
    expect(existsSync(join(configDir, 'projects'))).toBe(false);
    expect(existsSync(join(configDir, 'settings.json'))).toBe(true);
  });
});
