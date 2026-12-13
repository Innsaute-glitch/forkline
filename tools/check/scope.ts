// check-scope: where behaviour changed against the baseline. It never fails on a change; whether a
// change was intended is judged against the plan by whoever reads the report.
//   npm run check:scope -- --label <name> [--base <git ref>] [--no-wire]
// The default base is the tag in SCOPE_BASE_TAG. The baseline tree is extracted with `git archive`
// (no checkout, no change to this working tree) and cached by commit under /tmp/forkline-scope/.
// The same probe (probe.ts) runs against both trees with this checkout's fixtures and the same temp
// paths; every differing output is one area. The current tree includes uncommitted changes.
// Writes tasks/scope/<label>.txt (last line UNCHANGED or CHANGED n areas) and a diff per area under
// tasks/scope/<label>/. Outputs the probe could not produce are listed as NOT PROBED and counted on
// the last line. Exit 0 whatever changed; exit 2 only when the tool itself cannot run.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Observation, ProbeOutput } from './probe.js';

const SCOPE_BASE_TAG = 'scope-base';
const CACHE = '/tmp/forkline-scope';

const here = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..'));

function parseArgs(argv: string[]): { label: string; base: string; wire: boolean } {
  let label = '';
  let base = SCOPE_BASE_TAG;
  let wire = true;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--label') label = argv[++i] ?? '';
    else if (arg === '--base') base = argv[++i] ?? '';
    else if (arg === '--no-wire') wire = false;
    else throw new Error(`unknown argument ${arg}`);
  }
  if (!/^[\w.-]+$/.test(label)) throw new Error('--label <name> is required (letters, digits, . _ -)');
  if (!base) throw new Error('--base needs a git ref');
  return { label, base, wire };
}

const git = (...argv: string[]): string => execFileSync('git', ['-C', here, ...argv], { encoding: 'utf8' }).trim();

/** The baseline tree, extracted once per commit, with dependencies ready. */
function baselineTree(commit: string): string {
  const dir = join(CACHE, `base-${commit}`);
  if (existsSync(join(dir, '.ready'))) return dir;
  const tmp = `${dir}.tmp-${process.pid}`;
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  const archive = spawnSync('bash', ['-c', `git -C "$1" archive "$2" | tar -x -C "$3"`, 'archive', here, commit, tmp], { encoding: 'utf8' });
  if (archive.status !== 0) throw new Error(`git archive ${commit} failed: ${archive.stderr}`);
  const sameLock = readFileSync(join(tmp, 'package-lock.json'), 'utf8') === readFileSync(join(here, 'package-lock.json'), 'utf8');
  if (sameLock) {
    symlinkSync(realpathSync(join(here, 'node_modules')), join(tmp, 'node_modules'));
  } else {
    console.log(`check-scope: the baseline has other dependencies; installing them in ${dir} (once per commit)`);
    const install = spawnSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: tmp, encoding: 'utf8' });
    if (install.status !== 0) throw new Error(`npm ci for the baseline failed: ${install.stderr.slice(-2000)}`);
  }
  writeFileSync(join(tmp, '.ready'), commit);
  rmSync(dir, { recursive: true, force: true });
  renameSync(tmp, dir);
  return dir;
}

function runProbe(tree: string, out: string, wire: boolean): ProbeOutput {
  // Same work path for both trees: paths derived from it (the scratchpad, for one) then match.
  const work = join(CACHE, 'run', 'work');
  rmSync(join(CACHE, 'run'), { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const tsx = join(here, 'node_modules', '.bin', 'tsx');
  const probe = join(here, 'tools', 'check', 'probe.ts');
  const argv = [probe, '--root', tree, '--fixtures', join(here, 'fixtures'), '--work', work, '--out', out, ...(wire ? [] : ['--no-wire'])];
  const result = spawnSync(tsx, argv, { cwd: tree, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, FORKLINE_CONFIG: '' } });
  rmSync(join(CACHE, 'run'), { recursive: true, force: true });
  if (result.status !== 0) throw new Error(`probe failed on ${tree}:\n${(result.stderr || result.stdout).slice(-3000)}`);
  return JSON.parse(readFileSync(out, 'utf8')) as ProbeOutput;
}

/** Up to three JSON paths where the two values first differ. */
function differingPaths(a: unknown, b: unknown, path = '', found: string[] = []): string[] {
  if (found.length >= 3) return found;
  if (JSON.stringify(a) === JSON.stringify(b)) return found;
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  if (isObj(a) && isObj(b) && Array.isArray(a) === Array.isArray(b)) {
    if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) found.push(`${path || '.'} length ${a.length} → ${b.length}`);
    for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])]) {
      differingPaths(a[key], b[key], Array.isArray(a) ? `${path}[${key}]` : `${path}.${key}`, found);
      if (found.length >= 3) break;
    }
    return found;
  }
  found.push(path || '.');
  return found;
}

const slug = (key: string): string => key.replace(/[^\w.-]+/g, '_').slice(0, 120);

function main(): number {
  const { label, base, wire } = parseArgs(process.argv.slice(2));
  let commit: string;
  try {
    commit = git('rev-parse', '--verify', `${base}^{commit}`);
  } catch {
    console.log(`check-scope: no baseline: '${base}' is not a git ref here. Create the tag or pass --base.`);
    return 2;
  }
  const head = git('rev-parse', 'HEAD');
  const dirty = git('status', '--porcelain', '--untracked-files=normal').length > 0;
  const outDir = join(here, 'tasks', 'scope');
  const diffDir = join(outDir, label);
  rmSync(diffDir, { recursive: true, force: true });
  mkdirSync(diffDir, { recursive: true });

  const started = Date.now();
  const baseTree = baselineTree(commit);
  const before = runProbe(baseTree, join(diffDir, '.base.json'), wire);
  const after = runProbe(here, join(diffDir, '.current.json'), wire);
  rmSync(join(diffDir, '.base.json'), { force: true });
  rmSync(join(diffDir, '.current.json'), { force: true });

  const lines: string[] = [];
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  for (const key of keys) {
    const a: Observation | undefined = before[key];
    const b: Observation | undefined = after[key];
    if (a && b && JSON.stringify(a.value) === JSON.stringify(b.value)) continue;
    const area = (b ?? a)!.area;
    const file = join(diffDir, `${slug(key)}.diff`);
    const baseFile = `${file}.base.json`;
    const currentFile = `${file}.current.json`;
    writeFileSync(baseFile, a ? `${JSON.stringify(a.value, null, 2)}\n` : '');
    writeFileSync(currentFile, b ? `${JSON.stringify(b.value, null, 2)}\n` : '');
    const diff = spawnSync('diff', ['-u', '--label', `base ${base}`, '--label', 'current', baseFile, currentFile], { encoding: 'utf8' });
    writeFileSync(file, diff.stdout);
    rmSync(baseFile);
    rmSync(currentFile);
    const what = !a ? 'new output' : !b ? 'output gone' : differingPaths(a.value, b.value).join(', ');
    lines.push(`${area} — ${what} — ${relative(here, file)}`);
  }

  // An output that could not be probed compares equal when it fails the same way in both trees,
  // so each one is listed: a layer that cannot be probed is not unchanged, it is unknown.
  const notProbed = Object.values(after)
    .filter((o) => typeof o.value === 'object' && o.value !== null && 'probeError' in o.value)
    .map((o) => `NOT PROBED ${o.area}: ${String((o.value as { probeError: unknown }).probeError).slice(0, 200)}`);
  const last = lines.length === 0 ? 'UNCHANGED' : `CHANGED ${lines.length} areas`;
  // Counts per area without the fixture part, so a wide change reads at a glance.
  const counts = new Map<string, number>();
  for (const line of lines) {
    const head = line.split(' · ')[0]!.split(' — ')[0]!;
    counts.set(head, (counts.get(head) ?? 0) + 1);
  }
  const summary = lines.length > 0 ? [`summary: ${[...counts].map(([area, n]) => `${area} ×${n}`).join('; ')}`] : [];
  const report = [
    `check-scope ${label}: base ${base} (${commit.slice(0, 7)}), current ${head.slice(0, 7)}${dirty ? ' plus uncommitted changes' : ''}, wire ${wire ? 'on' : 'off'}, ${Object.keys(after).length} outputs, ${Math.round((Date.now() - started) / 1000)} s`,
    ...summary,
    ...lines,
    ...notProbed,
    notProbed.length === 0 ? last : `${last} (${notProbed.length} outputs not probed)`,
  ];
  if (lines.length === 0) rmSync(diffDir, { recursive: true, force: true });
  writeFileSync(join(outDir, `${label}.txt`), `${report.join('\n')}\n`);
  console.log(report.join('\n'));
  console.log(`(report: ${relative(here, join(outDir, `${label}.txt`))})`);
  return 0;
}

try {
  process.exit(main());
} catch (error) {
  console.error(`check-scope: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}
