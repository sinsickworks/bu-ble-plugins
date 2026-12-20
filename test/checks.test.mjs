import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import {
    checkBuild, checkEvals, checkIcon, checkManifests, checkOpenAiYaml, checkPayload, checkReadme, checkSkill, checkSkillCommands,
    checkRepository, pngSize, runChecks,
} from '../scripts/check.mjs';
import { ICON, REPOSITORY, ROOT, SKILL_DIR, SHARED_PAYLOAD } from '../scripts/lib.mjs';

const fixtures = [];
after(() => fixtures.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** A throwaway copy of the plugin source, changed by `mutate`. */
function fixture(mutate = () => {}) {
    const root = mkdtempSync(join(tmpdir(), 'bu-ble-plugin-fixture-'));
    fixtures.push(root);
    for (const entry of ['.claude-plugin', '.codex-plugin', 'plugin.json', 'evals', ...SHARED_PAYLOAD]) {
        const base = entry === 'evals' ? REPOSITORY : ROOT;
        cpSync(join(base, entry), join(root, entry), { recursive: true, filter: (source) => !/[\\/]results([\\/]|$)/.test(source) });
    }
    mutate(root);
    return root;
}

const edit = (root, path, change) => writeFileSync(join(root, path), change(readFileSync(join(root, path), 'utf8')));
const skill = `${SKILL_DIR}/SKILL.md`;
const yaml = `${SKILL_DIR}/agents/openai.yaml`;
const addToSkill = (text) => (root) => edit(root, skill, (body) => `${body}\n${text}\n`);
const has = (problems, pattern) => assert.ok(problems.some((problem) => pattern.test(problem)), `expected a problem matching ${pattern}, got:\n${problems.join('\n') || '(none)'}`);

test('the plugin source passes every check', () => {
    const failures = runChecks().filter(({ problems }) => problems.length);
    assert.deepEqual(failures, []);
});

test('a fresh copy of the source passes every check', () => {
    const root = fixture();
    assert.deepEqual(runChecks(root).filter(({ problems }) => problems.length), []);
});

test('a Git marketplace with the wrong source path or unlisted files is rejected', () => {
    const repo = mkdtempSync(join(tmpdir(), 'bu-ble-plugin-checkout-'));
    fixtures.push(repo);
    for (const entry of ['.agents', '.claude-plugin', 'plugins', 'LICENSE']) {
        cpSync(join(REPOSITORY, entry), join(repo, entry), { recursive: true });
    }
    assert.deepEqual(checkRepository(repo), []);
    edit(repo, '.claude-plugin/marketplace.json', (text) => text.replace('./plugins/bu-ble', './wrong'));
    writeFileSync(join(repo, 'plugins/bu-ble/ignored.log'), 'temporary');
    const problems = checkRepository(repo);
    has(problems, /marketplace\.json is out of date/);
    has(problems, /Unexpected file.*ignored\.log/);
});

describe('skill', () => {
    test('a second SKILL.md is a duplicated skill source', () => {
        has(checkSkill(fixture((root) => cpSync(join(root, 'skills/share-web-app'), join(root, 'skills/share-web-app-copy'), { recursive: true }))), /exactly one skill source/);
    });
    test('CRLF frontmatter is rejected', () => {
        has(checkSkill(fixture((root) => edit(root, skill, (text) => text.replace(/\n/g, '\r\n')))), /LF line endings/);
    });
    test('angle brackets and unknown keys in frontmatter are rejected', () => {
        const root = fixture((dir) => edit(dir, skill, (text) => text.replace('description: Share', 'disable-model-invocation: true\ndescription: Share <b>')));
        const problems = checkSkill(root);
        has(problems, /angle brackets/);
        has(problems, /"disable-model-invocation" is not accepted/);
    });
    test('links must resolve and URLs stay on bu-ble.com', () => {
        const problems = checkSkill(fixture(addToSkill('See [the guide](#missing-heading), [notes](references/none.md) and https://example.com/host.')));
        has(problems, /#missing-heading has no matching heading/);
        has(problems, /references\/none\.md does not point/);
        has(problems, /example\.com/);
    });
    test('the manual route goes to the page for making a bubble, not the plain home page', () => {
        const problems = checkSkill(fixture((root) => edit(root, skill, (text) => text.replace('https://bu-ble.com/?make=1', 'https://bu-ble.com'))));
        has(problems, /must send people who share by hand to https:\/\/bu-ble\.com\/\?make=1/);
        has(problems, /sends people to https:\/\/bu-ble\.com;/);
    });
    test('the facts a person must hear before a public share stay in the skill and the README', () => {
        const root = fixture((dir) => {
            edit(dir, skill, (text) => text.replaceAll('WebRTC', 'a modern browser').replace('Vercel and others', 'and others'));
            edit(dir, 'README.md', (text) => text.replaceAll('IP address', 'location'));
        });
        has(checkSkill(root), /SKILL\.md no longer says that both browsers need WebRTC/);
        has(checkSkill(root), /description no longer excludes Vercel/);
        has(checkReadme(root), /README\.md no longer says that a direct connection can reveal/);
    });
    test('a concrete local port or launcher link is never written into the skill', () => {
        has(checkSkill(fixture(addToSkill('Open http://127.0.0.1:5173/#abc to approve.'))), /127\.0\.0\.1:5173/);
    });
});

describe('brand icon', () => {
    test('the icon is the pinned 512 x 512 PNG', () => {
        assert.deepEqual(pngSize(readFileSync(join(ROOT, ICON))), { width: 512, height: 512 });
        const changed = fixture((root) => {
            const bytes = readFileSync(join(root, ICON));
            bytes[bytes.length - 20] ^= 0xff;
            writeFileSync(join(root, ICON), bytes);
        });
        has(checkIcon(changed), /not the pinned bu-ble brand icon/);
        has(checkIcon(fixture((root) => writeFileSync(join(root, ICON), 'not a png'))), /not a complete PNG/);
        has(checkIcon(fixture((root) => rmSync(join(root, ICON)))), /logo\.png is missing/);
    });
    test('every manifest and openai.yaml point to the one icon file', () => {
        const root = fixture((dir) => {
            edit(dir, '.claude-plugin/plugin.json', (text) => text.replace(`"./${ICON}"`, '"./assets/logo.png"'));
            edit(dir, '.codex-plugin/plugin.json', (text) => text.replace(`"logo": "./${ICON}"`, '"logo": "./assets/logo.png"'));
            edit(dir, yaml, (text) => text.replace('icon_large: "./assets/logo.png"', 'icon_large: "./assets/large.png"'));
        });
        const problems = checkIcon(root);
        has(problems, /\.claude-plugin\/plugin\.json icon must be/);
        has(problems, /interface\.logo must be/);
        has(problems, /icon_large must be "\.\/assets\/logo\.png"/);
        has(checkManifests(root), /\.\/assets\/logo\.png does not exist/);
    });
});

describe('user README', () => {
    const addToReadme = (text) => (root) => edit(root, 'README.md', (body) => `${body}\n${text}\n`);
    test('both builds need it, with enough words to explain the plugin', () => {
        has(checkReadme(fixture((root) => rmSync(join(root, 'README.md')))), /README\.md is missing/);
        has(checkReadme(fixture((root) => writeFileSync(join(root, 'README.md'), '# bu-ble\n\nShare a page at https://bu-ble.com/?make=1.\n'))), /words of text; the plugin directory expects at least 40/);
    });
    test('it never leans on files that stay in the source folder', () => {
        const problems = checkReadme(fixture(addToReadme('Build it with `node scripts/build.mjs`, see [the notes](DEVELOPMENT.md) and run `npx bu-ble share x.html`.')));
        has(problems, /refers to something that stays in the source folder/);
        has(problems, /links to DEVELOPMENT\.md, which doesn't ship/);
        has(problems, /installs or runs a package/);
    });
    test('it sends people to the page for making a bubble', () => {
        const problems = checkReadme(fixture((root) => edit(root, 'README.md', (text) => text.replace('https://bu-ble.com/?make=1', 'https://bu-ble.com/'))));
        has(problems, /must send people who share by hand/);
        has(problems, /sends people to https:\/\/bu-ble\.com\//);
        has(checkReadme(fixture(addToReadme('Or host it at https://example.com.'))), /example\.com/);
    });
    test('private and monorepo paths in it never ship', () => {
        has(checkPayload(fixture(addToReadme('Copied from apps/web/public/logo.png by dev@example.com.'))), /README\.md contains a path into the bu-ble monorepo/);
    });
});

describe('skill commands follow docs/cli-share-v1.md', () => {
    test('package runners are refused', () => {
        has(checkSkillCommands(fixture(addToSkill('Run `npx @bu-ble/cli share game.html`.'))), /installs or runs a package/);
        has(checkSkillCommands(fixture(addToSkill('Run `npm install -g bu-ble`.'))), /installs or runs a package/);
    });
    test('unknown subcommands and flags are refused', () => {
        const problems = checkSkillCommands(fixture(addToSkill('Run `bu-ble publish game.html` or `bu-ble share game.html --yes` or `bu-ble pack game.html --json`.')));
        has(problems, /"bu-ble publish"/);
        has(problems, /"--yes" is not a flag of "bu-ble share"/);
        has(problems, /needs --out/);
    });
    test('flags that take a value need one', () => {
        has(checkSkillCommands(fixture(addToSkill('Run `bu-ble share game.html --timeout --json`.'))), /"--timeout" needs a value/);
    });
    test('bundle requires a destination and JSON and refuses share flags', () => {
        const problems = checkSkillCommands(fixture((dir) => edit(dir, skill,
            (text) => text.replace('bu-ble bundle PAGE --out NEW.html --json', 'bu-ble bundle PAGE --no-open'))));
        has(problems, /"bu-ble bundle" needs --out/);
        has(problems, /"--no-open" is not a flag of "bu-ble bundle"/);
        has(problems, /never runs "bu-ble bundle/);
    });
    test('the development origin must be loopback with a port', () => {
        has(checkSkillCommands(fixture(addToSkill('Set `BUBLE_DEV_ORIGIN=https://staging.bu-ble.com`.'))), /BUBLE_DEV_ORIGIN must be/);
        has(checkSkillCommands(fixture(addToSkill('Set `BUBLE_TOKEN=abc bu-ble check x --json`.'))), /sets BUBLE_TOKEN/);
    });
    test('share must ask for JSON', () => {
        const root = fixture((dir) => edit(dir, skill, (text) => text.replaceAll('bu-ble share FILE --json', 'bu-ble share FILE')));
        has(checkSkillCommands(root), /never runs "bu-ble share \.\.\. --json"/);
    });
});

describe('openai.yaml', () => {
    test('implicit invocation stays on', () => {
        has(checkOpenAiYaml(fixture((root) => edit(root, yaml, (text) => text.replace('allow_implicit_invocation: true', 'allow_implicit_invocation: false')))), /implicit invocation must stay enabled/);
    });
    test('short description length, quoting and the $skill mention are enforced', () => {
        const root = fixture((dir) => edit(dir, yaml, (text) => text
            .replace(/short_description: ".*"/, 'short_description: "Share a page"')
            .replace(/display_name: ".*"/, 'display_name: Share Web App')
            .replace('$share-web-app', 'the skill')));
        const problems = checkOpenAiYaml(root);
        has(problems, /25-64 characters/);
        has(problems, /quote the string value/);
        has(problems, /must mention \$share-web-app/);
    });
});

describe('manifests', () => {
    test('the public listing needs a short subtitle and a secure support link', () => {
        const root = fixture((dir) => edit(dir, '.codex-plugin/plugin.json', (text) => {
            const card = JSON.parse(text);
            card.interface.shortDescription = 'x'.repeat(31);
            card.interface.supportURL = 'mailto:help@example.com';
            return JSON.stringify(card);
        }));
        const problems = checkManifests(root);
        has(problems, /subtitle/);
        has(problems, /supportURL must be an absolute HTTPS URL/);
    });
    test('shared fields must agree', () => {
        const root = fixture((dir) => edit(dir, '.codex-plugin/plugin.json', (text) => {
            const manifest = JSON.parse(text);
            manifest.version += '-mismatch';
            return JSON.stringify(manifest);
        }));
        has(checkManifests(root), /"version" differs/);
    });
    test('hooks, servers and stray manifests are refused', () => {
        const root = fixture((dir) => {
            edit(dir, '.claude-plugin/plugin.json', (text) => text.replace('"homepage"', '"hooks": { "SessionStart": [] },\n  "homepage"'));
            writeFileSync(join(dir, 'plugin.json'), '{}');
        });
        const problems = checkManifests(root);
        has(problems, /"hooks" adds code/);
        has(problems, /plugin\.json at the plugin root/);
    });
    test('the onboarding skill must exist inside the plugin', () => {
        has(checkManifests(fixture((root) => edit(root, '.codex-plugin/plugin.json', (text) => text.replace('./skills/share-web-app/SKILL.md', './skills/setup/SKILL.md')))), /onboardingSkill|does not exist/);
    });
});

describe('installable payload', () => {
    test('the plugin and standalone skill must keep matching MIT notices', () => {
        has(checkPayload(fixture((root) => rmSync(join(root, 'LICENSE')))), /LICENSE is listed in SHARED_PAYLOAD but missing/);
        has(checkPayload(fixture((root) => writeFileSync(join(root, SKILL_DIR, 'LICENSE'), 'MIT'))), /standalone skill LICENSE must match/);
        has(checkSkill(fixture((root) => edit(root, skill, (text) => text.replace('license: MIT', 'license: UNLICENSED')))), /declare the MIT license/);
    });
    test('local paths, emails and monorepo paths never ship', () => {
        const problems = checkPayload(fixture(addToSkill('Built from C:\\Users\\me\\bu-ble by dev@example.com; see apps/web/src.')));
        has(problems, /absolute Windows path/);
        has(problems, /email address/);
        has(problems, /bu-ble monorepo/);
    });
    test('only allowlisted files ship, and every allowlisted file must exist', () => {
        has(checkPayload(fixture((root) => writeFileSync(join(root, SKILL_DIR, 'notes.md'), '# Notes\n'))), /skills\/share-web-app\/notes\.md is not in SHARED_PAYLOAD/);
        has(checkPayload(fixture((root) => rmSync(join(root, yaml)))), /openai\.yaml is listed in SHARED_PAYLOAD but missing/);
    });
});

describe('eval suite', () => {
    test('both languages need activation and exclusion cases', () => {
        const root = fixture((dir) => {
            for (const name of ['ko-netlify-deploy', 'ko-explain-html', 'ko-confidential-salary-list', 'ko-vercel-single-page']) rmSync(join(dir, 'evals/exclusion', name), { recursive: true });
        });
        has(checkEvals(root), /exclusion case\(s\) tagged lang-ko/);
    });
    test('exclusion graders must score in both arms, and runs stay read-only', () => {
        const root = fixture((dir) => {
            edit(dir, 'evals/exclusion/en-github-pages/graders/skill-not-used.md', (text) => text.replace('arm: both\n', ''));
            edit(dir, 'evals/activation/en-share-prototype-link/prompt.md', (text) => text.replace('[Read, Glob, Grep, Skill]', '[Read, Bash]'));
        });
        const problems = checkEvals(root);
        has(problems, /en-github-pages: an exclusion case needs/);
        has(problems, /"Bash" is not a read-only tool/);
    });
    test('unknown grader options are refused', () => {
        has(checkEvals(fixture((root) => edit(root, 'evals/activation/ko-quiz-link-now/graders/skill-fired.md', (text) => text.replace('min: 1', 'min: 1\nexpected: yes')))), /"expected" is not a tool_used grader option/);
    });
});

test('builds are deterministic and each client gets only its own manifest', () => {
    assert.deepEqual(checkBuild(fixture()), []);
    assert.deepEqual(checkPayload(fixture()), []);
});
