import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { build, installOpenCode, listFiles, REPOSITORY, ROOT, SKILL_DIR, treeDigest } from '../scripts/lib.mjs';

function project(t) {
    const dir = mkdtempSync(join(tmpdir(), 'bu-ble-plugin-test-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

test('OpenCode archive and project install contain only the shared instructions and MIT license', (t) => {
    const dir = project(t);
    const out = join(project(t), 'out');
    const hashes = build(out);
    const result = spawnSync(process.execPath, [join(REPOSITORY, 'scripts/install-opencode.mjs'), dir], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(treeDigest(dir).digest, hashes.opencode);
    const target = join(dir, '.opencode', SKILL_DIR);
    assert.deepEqual(listFiles(target), ['LICENSE', 'SKILL.md']);
    for (const name of listFiles(target)) assert.deepEqual(readFileSync(join(target, name)), readFileSync(join(ROOT, SKILL_DIR, name)));
});

test('install refuses an absent project and preserves existing skill copies', (t) => {
    const dir = project(t);
    assert.throws(() => installOpenCode(join(dir, 'absent')), /ENOENT/);
    for (const source of ['.opencode', '.agents', '.claude']) {
        const existing = project(t);
        const folder = join(existing, source, SKILL_DIR);
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, 'SKILL.md'), 'custom');
        const before = treeDigest(existing);
        assert.throws(() => installOpenCode(existing), /already present/);
        assert.deepEqual(treeDigest(existing), before);
    }
});

test('install refuses redirected project skill paths', (t) => {
    const dir = project(t);
    const outside = project(t);
    mkdirSync(join(dir, '.opencode'));
    symlinkSync(outside, join(dir, '.opencode', 'skills'), process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => installOpenCode(dir), /real directory/);
    assert.equal(existsSync(join(outside, 'share-web-app')), false);
});
