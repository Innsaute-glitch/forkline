// Contract snapshot: every name and fixed text in src/constants.ts and every error status in
// src/errors.ts, pinned in fixtures/contract/snapshot.json. Other systems rely on these (clients read
// the headers and error codes, the model sees the fixed text), so a change fails `check` unless a
// line in tasks/approved-changes/*.tsv approves that exact item with its exact new value:
//   contract <TAB> * <TAB> <item>=<new value, as in the failure line> <TAB> <the decisions.md line>
// e.g. `constants.ADJUSTMENT.toolsIgnored="tools-dropped"`; a removed item is `<item>=(removed)`.
// Name and value both: a stale approval, or one from another task, cannot cover a different change.
// After an approved change is merged and the baseline moves, the orchestrator rewrites the snapshot:
//   UPDATE_CONTRACT_SNAPSHOT=1 npx vitest run src/test/contract-snapshot.test.ts
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as constants from '../constants.js';
import { STATUS_BY_CODE } from '../errors.js';

const SNAPSHOT = new URL('../../fixtures/contract/snapshot.json', import.meta.url);
const APPROVALS = new URL('../../tasks/approved-changes/', import.meta.url);

/** Item name to its value as JSON, one item per leaf: `constants.ADJUSTMENT.toolsIgnored`. */
function contractItems(): Record<string, string> {
  const items: Record<string, string> = {};
  const add = (name: string, value: unknown): void => {
    if (typeof value === 'function') {
      items[`${name}(<field>)`] = JSON.stringify((value as (field: string) => unknown)('<field>'));
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, inner] of Object.entries(value)) add(`${name}.${key}`, inner);
    } else {
      items[name] = JSON.stringify(value);
    }
  };
  for (const [name, value] of Object.entries(constants)) add(`constants.${name}`, value);
  for (const [code, status] of Object.entries(STATUS_BY_CODE)) items[`errors.STATUS_BY_CODE.${code}`] = JSON.stringify(status);
  return Object.fromEntries(Object.entries(items).sort(([a], [b]) => a.localeCompare(b)));
}

interface Approval {
  file: string;
  item: string;
  decision: string;
}

function approvals(): Approval[] {
  if (!existsSync(APPROVALS)) return [];
  const found: Approval[] = [];
  for (const file of readdirSync(APPROVALS).filter((name) => name.endsWith('.tsv'))) {
    for (const line of readFileSync(new URL(file, APPROVALS), 'utf8').split('\n')) {
      if (line.trim() === '' || line.startsWith('#')) continue;
      const [kind, , item, decision] = line.split('\t');
      if (kind === 'contract' && item !== undefined) found.push({ file, item, decision: decision ?? '' });
    }
  }
  return found;
}

describe('contract snapshot', () => {
  it('matches fixtures/contract/snapshot.json, except approved items', () => {
    const current = contractItems();
    if (process.env.UPDATE_CONTRACT_SNAPSHOT === '1') {
      writeFileSync(SNAPSHOT, `${JSON.stringify(current, null, 2)}\n`);
      return;
    }
    const pinned = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as Record<string, string>;
    const approved = approvals();
    // Exact `item=value` only: a partial match could switch the comparison off for many items.
    const isApproved = (change: string): boolean => approved.some((approval) => approval.item === change);
    const unapproved: string[] = [];
    for (const item of [...new Set([...Object.keys(pinned), ...Object.keys(current)])].sort()) {
      if (pinned[item] === current[item]) continue;
      const change = `${item}=${current[item] ?? '(removed)'}`;
      if (isApproved(change)) continue;
      unapproved.push(`${change}   (was ${pinned[item] ?? '(new)'})`);
    }
    expect(unapproved, 'contract items changed without a line in tasks/approved-changes/').toEqual([]);
  });

  it('has a decisions.md line for every approval', () => {
    const missing = approvals().filter((approval) => approval.decision.trim() === '');
    expect(missing.map((approval) => `${approval.file}: ${approval.item}`)).toEqual([]);
  });
});
