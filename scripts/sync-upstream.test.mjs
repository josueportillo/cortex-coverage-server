import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { draftChangelog, parseArgs, run } from './sync-upstream.mjs';

const sh = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();

function makeUpstream() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-upstream-'));
  sh(dir, 'init', '-q', '-b', 'main');
  sh(dir, 'config', 'user.email', 'test@example.com');
  sh(dir, 'config', 'user.name', 'test');
  const commit = (files, msg) => {
    for (const [f, body] of Object.entries(files)) {
      const p = path.join(dir, f);
      if (body === null) fs.rmSync(p);
      else {
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.writeFileSync(p, body);
      }
    }
    sh(dir, 'add', '-A');
    sh(dir, 'commit', '-q', '-m', msg);
    return sh(dir, 'rev-parse', 'HEAD');
  };
  return { dir, commit };
}

function makeTarget() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-target-'));
  fs.writeFileSync(
    path.join(dir, 'CHANGELOG.md'),
    '# Changelog\n\n## [Unreleased]\n\n## [0.0.1] - 2026-12-08\n',
  );
  return dir;
}

test('parseArgs needs a source', () => {
  assert.throws(() => parseArgs([]), /--source/);
  assert.deepEqual(parseArgs(['--source', 'x', '--check']), {
    check: true,
    json: false,
    ref: 'HEAD',
    source: 'x',
  });
});

test('first sync copies webapp/ and records UPSTREAM without a changelog draft', () => {
  const up = makeUpstream();
  const sha = up.commit(
    { 'webapp/index.html': '<html>', 'webapp/vendor/a.js': 'a', 'other.txt': 'x' },
    'start',
  );
  const target = makeTarget();
  run(['--source', up.dir, '--target', target]);
  assert.equal(fs.readFileSync(path.join(target, 'web', 'index.html'), 'utf8'), '<html>');
  assert.equal(fs.readFileSync(path.join(target, 'web', 'vendor', 'a.js'), 'utf8'), 'a');
  assert.ok(!fs.existsSync(path.join(target, 'web', 'other.txt')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(target, 'UPSTREAM'), 'utf8')).commit, sha);
  assert.doesNotMatch(fs.readFileSync(path.join(target, 'CHANGELOG.md'), 'utf8'), /upstream/);
});

test('later sync classifies commits, skips local-only, removes deleted files, drafts changelog', () => {
  const up = makeUpstream();
  up.commit({ 'webapp/index.html': '1', 'webapp/old.js': 'old' }, 'start');
  const target = makeTarget();
  run(['--source', up.dir, '--target', target]);

  up.commit({ 'webapp/app.js': 'new' }, 'Add XTI suggestions');
  up.commit({ 'local/server.mjs': 's', 'webapp/old.js': null }, 'Add PDF endpoint');
  up.commit({ 'webapp/index.html': '2' }, 'Show plan usage\n\nlocal-only');
  up.commit({ 'README.md': 'r' }, 'Docs only');

  const report = JSON.parse(run(['--source', up.dir, '--target', target, '--check', '--json']));
  assert.deepEqual(
    report.webOnly.map((c) => c.subject),
    ['Add XTI suggestions'],
  );
  assert.deepEqual(
    report.serverContract.map((c) => c.subject),
    ['Add PDF endpoint'],
  );

  run(['--source', up.dir, '--target', target]);
  assert.ok(!fs.existsSync(path.join(target, 'web', 'old.js')));
  assert.equal(fs.readFileSync(path.join(target, 'web', 'index.html'), 'utf8'), '2');
  const cl = fs.readFileSync(path.join(target, 'CHANGELOG.md'), 'utf8');
  assert.match(
    cl,
    /- Add XTI suggestions \(upstream [0-9a-f]{7}\)\n- Add PDF endpoint \(upstream [0-9a-f]{7}\) \[server work needed\]/,
  );
  assert.doesNotMatch(cl, /plan usage|Docs only/);
  assert.match(run(['--source', up.dir, '--target', target, '--check']), /up to date/);
});

test('draftChangelog refuses a changelog without an Unreleased section', () => {
  assert.throws(
    () => draftChangelog('# Changelog\n', [{ subject: 's', short: 'abc1234', contract: false }]),
    /Unreleased/,
  );
});
