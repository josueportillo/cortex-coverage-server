#!/usr/bin/env node
/* Sync the browser app from cortex-reports into web/.
 *
 *   node scripts/sync-upstream.mjs --source ../cortex-reports [--ref <commit|branch>] [--check] [--json]
 *
 * --source  a local checkout of cortex-reports (needs its git history)
 * --ref     the commit or branch to sync to (default: HEAD of the source checkout)
 * --target  the root of this repo (default: the folder above scripts/)
 * --check   report what changed since the last sync, change nothing
 * --json    with --check, print the report as JSON (used by the upstream-watch workflow)
 *
 * A sync copies webapp/ into web/ byte for byte (removing files upstream removed), records the
 * commit in UPSTREAM, and drafts CHANGELOG lines under [Unreleased] from the commit subjects.
 * Commits whose message contains "local-only" are left out of the report and the draft.
 * Commits that touch local/server.mjs or docs/API.md change the server contract: those need
 * matching work in server/ and are listed separately. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_SRC = 'webapp';
const CONTRACT_PATHS = ['local/server.mjs', 'docs/API.md'];
const WATCHED = [WEB_SRC, ...CONTRACT_PATHS];

export function parseArgs(argv) {
  const out = { check: false, json: false, ref: 'HEAD' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') out.check = true;
    else if (a === '--json') out.json = true;
    else if (a === '--source' || a === '--ref' || a === '--target') {
      const v = argv[++i];
      if (!v) throw new Error(`${a} needs a value`);
      out[a.slice(2)] = v;
    } else throw new Error(`unknown argument: ${a}`);
  }
  if (!out.source) throw new Error('--source <path to cortex-reports checkout> is required');
  return out;
}

const git = (cwd, args, opts = {}) =>
  execFileSync('git', ['-C', cwd, ...args], { maxBuffer: 256 * 1024 * 1024, ...opts });
const gitText = (cwd, args) => git(cwd, args, { encoding: 'utf8' }).trim();

export function readUpstream(target) {
  try {
    return JSON.parse(fs.readFileSync(path.join(target, 'UPSTREAM'), 'utf8'));
  } catch {
    return null;
  }
}

/** Commits between the last synced commit and `commit` that touch the watched paths. */
export function pendingCommits(source, fromCommit, commit) {
  const range = fromCommit ? `${fromCommit}..${commit}` : commit;
  const log = gitText(source, ['log', '--format=%H%x1f%s%x1f%B%x1e', range, '--', ...WATCHED]);
  const commits = [];
  for (const rec of log.split('\x1e')) {
    const [sha, subject, body] = rec.trim().split('\x1f');
    if (!sha) continue;
    if (/local-only/i.test(body ?? '')) continue;
    const files = gitText(source, ['show', '--format=', '--name-only', sha]).split('\n').filter(Boolean);
    const contract = files.some((f) => CONTRACT_PATHS.includes(f));
    commits.push({ sha, short: sha.slice(0, 7), subject, contract });
  }
  return commits;
}

function copyWeb(source, commit, target) {
  const files = gitText(source, ['ls-tree', '-r', '--name-only', commit, '--', WEB_SRC])
    .split('\n')
    .filter(Boolean);
  if (!files.length) throw new Error(`${WEB_SRC}/ not found at ${commit}`);
  const webDir = path.join(target, 'web');
  const keep = new Set();
  for (const f of files) {
    const rel = path.relative(WEB_SRC, f);
    keep.add(path.normalize(rel));
    const dest = path.join(webDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, git(source, ['show', `${commit}:${f}`]));
  }
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(p);
        if (!fs.readdirSync(p).length) fs.rmdirSync(p);
      } else if (!keep.has(path.relative(webDir, p))) fs.rmSync(p);
    }
  };
  if (fs.existsSync(webDir)) walk(webDir);
  return files.length;
}

export function draftChangelog(changelog, commits) {
  if (!commits.length) return changelog;
  const lines = commits
    .slice()
    .reverse()
    .map((c) => `- ${c.subject} (upstream ${c.short})${c.contract ? ' [server work needed]' : ''}`)
    .join('\n');
  const marker = '## [Unreleased]';
  const at = changelog.indexOf(marker);
  if (at < 0) throw new Error('CHANGELOG.md has no "## [Unreleased]" section');
  const insertAt = at + marker.length;
  return `${changelog.slice(0, insertAt)}\n\n### Ported from cortex-reports (draft: sort into Added / Changed / Fixed)\n\n${lines}${changelog.slice(insertAt)}`;
}

export function run(argv) {
  const args = parseArgs(argv);
  const target = path.resolve(args.target ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
  const source = path.resolve(args.source);
  const commit = gitText(source, ['rev-parse', `${args.ref}^{commit}`]);
  const prev = readUpstream(target);
  const commits = pendingCommits(source, prev?.commit, commit);
  const report = {
    from: prev?.commit ?? null,
    to: commit,
    upToDate: prev?.commit === commit,
    webOnly: commits.filter((c) => !c.contract),
    serverContract: commits.filter((c) => c.contract),
  };

  if (args.check) {
    if (args.json) return JSON.stringify(report, null, 2);
    if (report.upToDate) return `web/ is up to date with ${commit.slice(0, 7)}.`;
    const fmt = (cs) => cs.map((c) => `- ${c.short} ${c.subject}`).join('\n') || '- none';
    return [
      `Upstream moved from ${prev?.commit?.slice(0, 7) ?? '(never synced)'} to ${commit.slice(0, 7)}.`,
      '',
      'Web only (port by syncing):',
      fmt(report.webOnly),
      '',
      'Server contract changed (needs work in server/):',
      fmt(report.serverContract),
    ].join('\n');
  }

  const count = copyWeb(source, commit, target);
  const branch = (
    args.ref === 'HEAD' ? gitText(source, ['rev-parse', '--abbrev-ref', 'HEAD']) : args.ref
  ).replace(/^origin\//, '');
  const upstream = {
    repo: 'josueportillo/cortex-reports',
    ref: branch,
    commit,
    syncedAt: new Date().toISOString().slice(0, 10),
  };
  fs.writeFileSync(path.join(target, 'UPSTREAM'), JSON.stringify(upstream, null, 2) + '\n');
  const clPath = path.join(target, 'CHANGELOG.md');
  if (!report.upToDate && prev) {
    fs.writeFileSync(clPath, draftChangelog(fs.readFileSync(clPath, 'utf8'), commits));
  }
  return [
    `Synced ${count} files from ${upstream.repo}@${commit.slice(0, 7)} (${branch}) into web/.`,
    `${commits.length} commit(s) since the last sync; ${report.serverContract.length} change the server contract.`,
    prev
      ? 'Draft CHANGELOG lines added under [Unreleased]; edit them before the PR.'
      : 'First sync: no CHANGELOG draft.',
  ].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(run(process.argv.slice(2)));
  } catch (e) {
    console.error(`sync-upstream: ${e.message}`);
    process.exit(1);
  }
}
