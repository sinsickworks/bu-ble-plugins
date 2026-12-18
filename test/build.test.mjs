import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ICON, REPOSITORY, ROOT, SKILL_DIR, build, listFiles, parseScalar, parseYaml, readJson, splitFrontmatter, treeDigest } from '../scripts/lib.mjs';

const temps = [];
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
const tempOut = () => {
    const dir = mkdtempSync(join(tmpdir(), 'bu-ble-plugin-test-'));
    temps.push(dir);
    return join(dir, 'out');
};

test('each client marketplace ships only its manifests, notices, README, skill and icon', () => {
    const out = tempOut();
    build(out);
    const shared = ['LICENSE', 'README.md', `${SKILL_DIR}/LICENSE`, `${SKILL_DIR}/SKILL.md`, `${SKILL_DIR}/agents/openai.yaml`, `${SKILL_DIR}/assets/logo.png`].map((file) => `plugins/bu-ble/${file}`);
    assert.deepEqual(listFiles(join(out, 'codex')), ['.agents/plugins/marketplace.json', 'plugins/bu-ble/.codex-plugin/plugin.json', 'plugins/bu-ble/plugin.json', ...shared].sort());
    assert.deepEqual(listFiles(join(out, 'claude-code')), ['.claude-plugin/marketplace.json', 'plugins/bu-ble/.claude-plugin/plugin.json', ...shared].sort());
});

test('Codex reads onboarding and interface metadata from the portable manifest', () => {
    const out = tempOut();
    build(out);
    const folder = join(out, 'codex/plugins/bu-ble');
    const portable = readJson(join(folder, 'plugin.json'));
    const { skills, onboardingSkill, interface: card, ...identity } = readJson(join(folder, '.codex-plugin/plugin.json'));
    assert.equal(skills, './skills/');
    assert.equal(onboardingSkill, './skills/share-web-app/SKILL.md');
    assert.deepEqual(portable, {
        $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
        ...identity, extensions: { 'com.openai': { onboardingSkill, interface: card } },
    });
});

test('the icon, README and both license copies ship byte for byte', () => {
    const out = tempOut();
    build(out);
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8').replace(/\r\n/g, '\n');
    const license = readFileSync(join(REPOSITORY, 'LICENSE'), 'utf8');
    assert.equal(readJson(join(REPOSITORY, 'package.json')).license, 'MIT');
    assert.match(license, /^MIT License\n\nCopyright \(c\) \d{4} sinsickworks\n/);
    for (const client of ['codex', 'claude-code']) {
        for (const file of ['LICENSE', `${SKILL_DIR}/LICENSE`]) {
            assert.equal(readFileSync(join(out, client, 'plugins/bu-ble', file), 'utf8'), license);
        }
        assert.ok(readFileSync(join(out, client, 'plugins/bu-ble', ICON)).equals(readFileSync(join(ROOT, ICON))));
        assert.equal(readFileSync(join(out, client, 'plugins/bu-ble/README.md'), 'utf8'), readme);
    }
});

test('marketplace entries follow each client\'s documented format', () => {
    const out = tempOut();
    build(out);
    const codex = readJson(join(out, 'codex/.agents/plugins/marketplace.json'));
    assert.equal(codex.name, 'bu-ble-plugins');
    assert.deepEqual(codex.plugins, [{
        name: 'bu-ble',
        source: { source: 'local', path: './plugins/bu-ble' },
        policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
        category: 'Developer Tools',
    }]);
    const claude = readJson(join(out, 'claude-code/.claude-plugin/marketplace.json'));
    assert.equal(claude.name, 'bu-ble-plugins');
    assert.equal(claude.owner.name, 'bu-ble');
    assert.equal(claude.plugins.length, 1);
    assert.equal(claude.plugins[0].source, './plugins/bu-ble');
    assert.equal('version' in claude.plugins[0], false);
});

test('two builds produce byte-identical trees', () => {
    const [a, b] = [tempOut(), tempOut()];
    assert.deepEqual(build(a), build(b));
    for (const client of ['codex', 'claude-code']) assert.deepEqual(treeDigest(join(a, client)), treeDigest(join(b, client)));
});

test('the skill is copied byte for byte with LF endings', () => {
    const out = tempOut();
    build(out);
    const source = readFileSync(join(ROOT, SKILL_DIR, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
    for (const client of ['codex', 'claude-code']) {
        assert.equal(readFileSync(join(out, client, 'plugins/bu-ble', SKILL_DIR, 'SKILL.md'), 'utf8'), source);
    }
});

test('the build refuses to replace folders it does not own', () => {
    assert.throws(() => build(ROOT), /Refusing to replace/);
    assert.throws(() => build(join(tmpdir(), 'somebody-elses-folder')), /Refusing to replace/);
    assert.ok(existsSync(join(ROOT, SKILL_DIR, 'SKILL.md')));
});

test('the YAML subset reads what the plugin uses and rejects the rest', () => {
    assert.deepEqual(parseYaml('interface:\n  display_name: "A"\n  n: 2\npolicy:\n  on: true\n'), { interface: { display_name: 'A', n: 2 }, policy: { on: true } });
    assert.deepEqual(parseScalar('[Read, "Glob", \'Skill\']'), ['Read', 'Glob', 'Skill']);
    assert.equal(parseScalar('"bu-ble\\\\.com"'), 'bu-ble\\.com');
    assert.throws(() => parseYaml('tags:\n  - one\n'), /unsupported YAML/);
    assert.throws(() => parseYaml('a: 1\na: 2\n'), /duplicate key/);
    assert.throws(() => parseYaml('a:\n\tb: 1\n'), /tabs/);
    assert.throws(() => parseScalar('a: b'), /quote the value/);
    assert.equal(splitFrontmatter('---\r\nname: x\r\n---\r\n'), null);
});
