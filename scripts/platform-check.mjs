#!/usr/bin/env node
// Runs the validators and installers that ship with the clients, against a fresh build, in
// throwaway config folders. Your own Codex and Claude Code settings are never read or changed:
// every client command gets its own temporary CODEX_HOME or CLAUDE_CONFIG_DIR and working folder.
// Nothing contacts bu-ble.com, no model is called, and nothing is submitted or published.
// Every directory finding fails the run, including a missing license.
//
//   node scripts/platform-check.mjs            skip a client that isn't installed
//   node scripts/platform-check.mjs --require  fail instead of skipping
//   node scripts/platform-check.mjs --repository  install the Git layout for both clients
//   node scripts/platform-check.mjs --opencode  also check native project skill discovery
//   node scripts/platform-check.mjs --keep     keep the temporary folders for inspection
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLIENTS, ICON, MARKETPLACE_NAME, REPOSITORY, ROOT, SKILL_DIR, SKILL_NAME, build, listFiles, readJson } from './lib.mjs';

const args = new Set(process.argv.slice(2));
const temp = mkdtempSync(join(tmpdir(), 'bu-ble-plugin-platform-'));
const out = join(temp, 'build');
const plugin = readJson(join(ROOT, '.claude-plugin/plugin.json')).name;
const id = `${plugin}@${MARKETPLACE_NAME}`;
const results = [];
/** Observations that neither pass nor fail a step. */
const notes = [];

const quote = (value) => (/^[\w@%+=:,./\\-]+$/.test(value) ? value : `"${value.replace(/"/g, '\\"')}"`);

/** Variables that would let a command reach a model with your credentials. No command here needs them, so they are removed. */
const CREDENTIALS = [
    'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX',
    'CLAUDE_CODE_USE_FOUNDRY', 'AWS_BEARER_TOKEN_BEDROCK', 'OPENAI_API_KEY', 'CODEX_API_KEY',
];

function cleanEnv(env, unset = CREDENTIALS) {
    const merged = { ...process.env, ...env };
    for (const name of unset) {
        for (const key of Object.keys(merged)) if (key.toUpperCase() === name) delete merged[key];
    }
    return merged;
}

/** Run a client command. On Windows, npm shims such as codex.cmd need a shell. */
function run(command, commandArgs, { cwd = temp, env = {}, unset = CREDENTIALS, timeout = 120_000 } = {}) {
    const windows = process.platform === 'win32';
    const result = spawnSync(windows ? [command, ...commandArgs].map(quote).join(' ') : command, windows ? [] : commandArgs, {
        cwd,
        env: cleanEnv(env, unset),
        encoding: 'utf8',
        shell: windows,
        timeout,
        windowsHide: true,
    });
    return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error };
}

const available = (command, versionArgs = ['--version']) => {
    const { status } = run(command, versionArgs, { timeout: 30_000 });
    return status === 0;
};

/** The last JSON value printed on stdout, for commands that print notices first. */
function lastJson(text) {
    const trimmed = text.trim();
    try {
        return JSON.parse(trimmed);
    } catch {
        const lines = trimmed.split('\n').reverse();
        for (const line of lines) {
            try {
                return JSON.parse(line);
            } catch { /* keep looking */ }
        }
        const start = trimmed.search(/[[{]/);
        return start >= 0 ? JSON.parse(trimmed.slice(start)) : undefined;
    }
}

async function step(client, name, action) {
    try {
        const detail = await action();
        results.push({ client, name, state: 'ok', detail });
    } catch (error) {
        results.push({ client, name, state: 'FAIL', detail: error.message });
    }
}

/**
 * One request to a local Codex app-server over stdio, the way the Codex app asks it. Plugin
 * requests read local files only; no model is involved. The server answers only while stdin is
 * open, so the request goes out after the initialize reply.
 */
function appServer(method, params, env) {
    return new Promise((resolvePromise, reject) => {
        const windows = process.platform === 'win32';
        const child = spawn(windows ? 'codex app-server' : 'codex', windows ? [] : ['app-server'], {
            cwd: temp, env: cleanEnv(env), shell: windows, windowsHide: true,
        });
        let buffer = '';
        let answer;
        // The server exits when its input ends. Settle only after it has, so the temporary
        // folders can be removed; stop the whole process tree only if it hangs.
        child.on('close', () => {
            clearTimeout(timer);
            if (answer?.error) reject(new Error(JSON.stringify(answer.error)));
            else if (answer) resolvePromise(answer.result);
            else reject(new Error(`codex app-server exited without answering ${method}`));
        });
        child.on('error', (error) => {
            clearTimeout(timer);
            reject(error);
        });
        const timer = setTimeout(() => {
            if (windows) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
            else child.kill();
        }, 60_000);
        const finish = (message) => {
            answer = message;
            child.stdin.end();
        };
        const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
        child.stdout.on('data', (data) => {
            buffer += data;
            let index;
            while ((index = buffer.indexOf('\n')) >= 0) {
                const line = buffer.slice(0, index).trim();
                buffer = buffer.slice(index + 1);
                let message;
                try {
                    message = JSON.parse(line);
                } catch {
                    continue;
                }
                if (message.id === 1) {
                    send({ method: 'initialized' });
                    send({ id: 2, method, params });
                } else if (message.id === 2) {
                    finish(message);
                }
            }
        });
        send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'bu-ble-plugin-check', version: '0.0.0' } } });
    });
}

const skip = (client, why) => results.push({ client, name: 'all', state: args.has('--require') ? 'FAIL' : 'skip', detail: why });

function expectOk(result, what) {
    if (result.status !== 0) {
        const output = `${result.stdout}\n${result.stderr}`.trim().split('\n').slice(-6).join(' | ');
        throw new Error(`${what} exited ${result.status ?? result.error?.message}: ${output}`);
    }
    return result;
}

function fresh(name) {
    const dir = join(temp, name);
    mkdirSync(dir, { recursive: true });
    return dir;
}

build(out);
const checkout = args.has('--repository') ? fresh('checkout') : null;
if (checkout) {
    for (const entry of ['.claude-plugin', '.agents', 'plugins']) {
        cpSync(join(REPOSITORY, entry), join(checkout, entry), { recursive: true });
    }
}

// --- Codex skill validator (skill-creator's quick_validate.py) -------------------------------
const codexHome = process.env.CODEX_HOME || join(homedir(), '.codex');
const quickValidate = join(codexHome, 'skills/.system/skill-creator/scripts/quick_validate.py');
const python = ['python3', 'python', 'py'].find((command) => available(command));
if (!existsSync(quickValidate)) skip('codex skill validator', 'quick_validate.py not found');
else if (!python) skip('codex skill validator', 'no Python found');
else {
    for (const [name, dir] of [
        ['source skill', join(ROOT, SKILL_DIR)],
        ['codex build', join(out, 'codex/plugins', plugin, SKILL_DIR)],
        ['claude-code build', join(out, 'claude-code/plugins', plugin, SKILL_DIR)],
    ]) {
        await step('codex skill validator', name, () => expectOk(run(python, [quickValidate, dir]), 'quick_validate.py').stdout.trim());
    }
}

// --- Claude Code --------------------------------------------------------------------------------
if (!available('claude')) skip('claude-code', 'claude not on PATH');
else {
    const env = { CLAUDE_CONFIG_DIR: fresh('claude-config') };
    const project = fresh('claude-project');
    const marketplace = checkout ?? join(out, 'claude-code');
    const pluginDir = join(marketplace, 'plugins', plugin);
    await step('claude-code', 'validate --strict marketplace', () => expectOk(run('claude', ['plugin', 'validate', '--strict', marketplace], { env }), 'validate').stdout.trim().split('\n').pop());
    await step('claude-code', 'validate --strict plugin', () => {
        const report = lastJson(expectOk(run('claude', ['plugin', 'validate', '--strict', '--json', pluginDir], { env }), 'validate').stdout);
        const skills = report?.provides?.skills ?? [];
        if (!skills.includes(`${plugin}:${SKILL_NAME}`)) throw new Error(`validator lists skills ${JSON.stringify(skills)}`);
        return `provides ${skills.join(', ')}`;
    });
    await step('claude-code', 'validate --strict source folder', () => expectOk(run('claude', ['plugin', 'validate', '--strict', ROOT], { env }), 'validate').stdout.trim().split('\n').pop());
    // Validate the installed plugin outside any repository so repository files cannot mask omissions.
    await step('claude-code', 'validate --profile directory --strict, standalone build', () => {
        const git = spawnSync('git', ['-C', pluginDir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true });
        if (git.status === 0) throw new Error(`the build is inside the repository ${git.stdout.trim()}; the standalone check needs a folder outside any repository`);
        const result = run('claude', ['plugin', 'validate', '--profile', 'directory', '--strict', '--json', pluginDir], { env });
        const report = lastJson(result.stdout);
        const directory = report?.directory;
        if (directory?.profile !== 'directory' || !Array.isArray(directory.findings)) throw new Error(`no directory report (exit ${result.status}): ${`${result.stdout}\n${result.stderr}`.trim().slice(-300)}`);
        const manifestIssues = [...(report.manifest?.errors ?? []), ...(report.manifest?.warnings ?? [])];
        if (manifestIssues.length) throw new Error(`manifest issues: ${JSON.stringify(manifestIssues)}`);
        if (directory.incomplete || directory.undecided?.length) throw new Error(`the review was incomplete: ${JSON.stringify(directory.undecided)}`);
        if (directory.findings.length) throw new Error(directory.findings.map((finding) => `${finding.code}: ${finding.message}`).join(' | '));
        if (result.status !== 0) throw new Error(`directory validation exited with ${result.status}`);
        return 'no directory findings';
    });
    await step('claude-code', 'session-only --plugin-dir', () => {
        const list = lastJson(expectOk(run('claude', ['--plugin-dir', pluginDir, 'plugin', 'list', '--json'], { env, cwd: project }), 'plugin list').stdout);
        const entry = list.find((item) => item.id === `${plugin}@inline`);
        if (!entry || entry.scope !== 'session' || entry.errors?.length) throw new Error(`unexpected entry ${JSON.stringify(entry)}`);
        return `${entry.id} (scope ${entry.scope})`;
    });
    await step('claude-code', 'marketplace add --scope local', () => {
        const result = lastJson(expectOk(run('claude', ['plugin', 'marketplace', 'add', marketplace, '--scope', 'local', '--json'], { env, cwd: project }), 'marketplace add').stdout);
        if (result.outcome !== 'ok') throw new Error(result.message);
        return result.message;
    });
    await step('claude-code', 'install --scope local', () => {
        const result = lastJson(expectOk(run('claude', ['plugin', 'install', id, '--scope', 'local', '--json'], { env, cwd: project }), 'install').stdout);
        if (result.outcome !== 'ok') throw new Error(result.message);
        const settings = readJson(join(project, '.claude/settings.local.json'));
        if (settings.enabledPlugins?.[id] !== true) throw new Error('the plugin is not enabled in .claude/settings.local.json');
        if (existsSync(join(env.CLAUDE_CONFIG_DIR, 'settings.json'))) throw new Error('a local-scope install wrote user settings');
        return result.message;
    });
    await step('claude-code', 'installed plugin loads', () => {
        const list = lastJson(expectOk(run('claude', ['plugin', 'list', '--json'], { env, cwd: project }), 'plugin list').stdout);
        const entry = list.find((item) => item.id === id);
        if (!entry?.enabled || entry.errors?.length) throw new Error(`unexpected entry ${JSON.stringify(entry)}`);
        const details = expectOk(run('claude', ['plugin', 'details', id], { env, cwd: project }), 'plugin details').stdout;
        if (!details.includes(SKILL_NAME)) throw new Error(`details do not list ${SKILL_NAME}`);
        return `${entry.id} enabled at ${entry.scope} scope; details list ${SKILL_NAME}`;
    });
    // A $0 cost ceiling lets the eval loader validate every case file while no run starts.
    // Credentials are removed as well, so no model can be reached.
    await step('claude-code', 'eval cases load (no model call)', () => {
        const target = fresh('eval-plugin');
        cpSync(pluginDir, target, { recursive: true });
        cpSync(join(REPOSITORY, 'evals'), join(target, 'evals'), {
            recursive: true, filter: (path) => !/[\\/]results([\\/]|$)/.test(path),
        });
        const result = run('claude', [
            'plugin', 'eval', target, '--ablation', 'none', '--runs', '1', '--max-cost-usd', '0', '--no-publish',
            '--output-dir', join(temp, 'eval-results'), '--trust-plugin',
        ], { env: { CLAUDE_CONFIG_DIR: fresh('claude-eval-config') }, unset: CREDENTIALS });
        const text = `${result.stdout}\n${result.stderr}`;
        if (/Couldn't load|✗/.test(text)) throw new Error(text.split('\n').filter((line) => line.includes('✗')).join(' | ') || 'case files failed to load');
        if (result.status !== 2 || !/cost ceiling/.test(text) || !/0 case\(s\)/.test(text)) {
            throw new Error(`expected the loader to stop at the $0 ceiling; exit ${result.status}: ${text.trim().split('\n').slice(-3).join(' | ')}`);
        }
        return 'every case file loads; no case ran';
    });
}

// --- Codex --------------------------------------------------------------------------------------
if (!available('codex')) skip('codex', 'codex not on PATH');
else {
    const env = { CODEX_HOME: fresh('codex-home') };
    const marketplace = checkout ?? join(out, 'codex');
    /** Skill names in the prompt Codex would send to the model, rendered locally without a model call. */
    const skillList = (cwd, homeEnv) => {
        const rendered = lastJson(expectOk(run('codex', ['debug', 'prompt-input', 'Share game.html with my friends.'], { env: homeEnv, cwd }), 'debug prompt-input').stdout);
        const strings = [];
        const walk = (value) => {
            if (typeof value === 'string') strings.push(value);
            else if (value && typeof value === 'object') Object.values(value).forEach(walk);
        };
        walk(rendered);
        const block = strings.join('\n').match(/### Available skills\n([\s\S]*?)<\/skills_instructions>/);
        if (!block) throw new Error('no skills list in the rendered prompt');
        return block[1].split('\n').map((line) => line.match(/^- (.+?): \(file: /)?.[1]).filter(Boolean);
    };
    await step('codex', 'marketplace add (temporary CODEX_HOME)', () => {
        const result = lastJson(expectOk(run('codex', ['plugin', 'marketplace', 'add', marketplace, '--json'], { env }), 'marketplace add').stdout);
        if (result.marketplaceName !== MARKETPLACE_NAME) throw new Error(JSON.stringify(result));
        return `${result.marketplaceName}`;
    });
    await step('codex', 'plugin list', () => {
        const list = lastJson(expectOk(run('codex', ['plugin', 'list', '--marketplace', MARKETPLACE_NAME, '--json', '--available'], { env }), 'plugin list').stdout);
        const entry = list.available?.find((item) => item.pluginId === id);
        if (!entry) throw new Error(`${id} is not offered: ${JSON.stringify(list)}`);
        return `${entry.pluginId} ${entry.version} (${entry.installPolicy})`;
    });
    await step('codex', 'plugin add', () => {
        const result = lastJson(expectOk(run('codex', ['plugin', 'add', id, '--json'], { env }), 'plugin add').stdout);
        const installed = listFiles(result.installedPath);
        const required = ['LICENSE', `${SKILL_DIR}/LICENSE`, `${SKILL_DIR}/SKILL.md`];
        if (required.some((file) => !installed.includes(file)) || (!checkout && installed.includes('.claude-plugin/plugin.json'))) throw new Error(`installed files: ${installed.join(', ')}`);
        const config = readFileSync(join(env.CODEX_HOME, 'config.toml'), 'utf8');
        if (!config.includes(`[plugins."${id}"]`)) throw new Error('config.toml does not enable the plugin');
        return `installed ${installed.length} files`;
    });
    // What the Codex app shows for the installed plugin: the card's icon and logo, and the skill's
    // icons, resolved by Codex itself. Each must be the shipped brand icon.
    await step('codex', 'plugin card and skill icons (app-server plugin/read)', async () => {
        const read = await appServer('plugin/read', { marketplacePath: join(marketplace, CLIENTS.codex.marketplace), pluginName: plugin }, env);
        const detail = read?.plugin;
        if (!detail?.summary?.enabled) throw new Error(`the plugin is not enabled: ${JSON.stringify(detail?.summary ?? read).slice(0, 300)}`);
        const skill = detail.skills?.find((item) => item.name === `${plugin}:${SKILL_NAME}`);
        if (!skill) throw new Error(`skills: ${JSON.stringify(detail.skills?.map((item) => item.name))}`);
        const icon = readFileSync(join(ROOT, ICON));
        const paths = {
            composerIcon: detail.summary.interface?.composerIcon,
            logo: detail.summary.interface?.logo,
            iconSmall: skill.interface?.iconSmall,
            iconLarge: skill.interface?.iconLarge,
        };
        for (const [field, path] of Object.entries(paths)) {
            if (!path || !existsSync(path) || !readFileSync(path).equals(icon)) throw new Error(`${field} resolves to ${JSON.stringify(path)}, not the brand icon`);
        }
        if (detail.onboardingSkill?.name !== skill.name) throw new Error(`Codex setup should open ${skill.name}`);
        return `${Object.keys(paths).join(', ')} resolve to the brand icon. Setup opens ${skill.name}.`;
    });
    await step('codex', 'implicit discovery after plugin install', () => {
        const names = skillList(fresh('codex-cwd'), env);
        if (!names.includes(`${plugin}:${SKILL_NAME}`)) throw new Error(`skills list: ${names.join(', ')}`);
        return `model sees ${plugin}:${SKILL_NAME}`;
    });
    await step('codex', 'implicit discovery from a project .agents/skills folder', () => {
        const project = fresh('codex-project');
        cpSync(join(out, 'codex/plugins', plugin, SKILL_DIR), join(project, '.agents/skills', SKILL_NAME), { recursive: true });
        const names = skillList(project, { CODEX_HOME: fresh('codex-home-project') });
        if (!names.includes(SKILL_NAME)) throw new Error(`skills list: ${names.join(', ')}`);
        return `model sees ${SKILL_NAME} only in that project`;
    });
}

// Request this check explicitly so contributors can still validate the two marketplace clients alone.
if (args.has('--opencode')) {
    await step('opencode', 'discover the project skill without calling a model', () => {
        const cwd = fresh('opencode-project');
        if (checkout) {
            expectOk(run(process.execPath, [join(REPOSITORY, 'scripts/install-opencode.mjs'), cwd]), 'install-opencode');
        } else {
            cpSync(join(out, 'opencode'), cwd, { recursive: true });
        }
        const home = fresh('opencode-home');
        const env = {
            HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: fresh('config'), XDG_DATA_HOME: fresh('data'),
            XDG_STATE_HOME: fresh('state'), XDG_CACHE_HOME: fresh('cache'),
            OPENCODE_DISABLE_MODELS_FETCH: 'true', OPENCODE_DISABLE_AUTOUPDATE: 'true',
        };
        const result = run('opencode', ['debug', 'skill', '--pure'], {
            cwd, env, unset: [...CREDENTIALS, 'OPENCODE_CONFIG', 'OPENCODE_CONFIG_CONTENT', 'OPENCODE_CONFIG_DIR'],
        });
        // The full output can contain unrelated local skills. Do not include it in errors.
        if (result.status !== 0) throw new Error('opencode debug skill --pure failed. Check your OpenCode version.');
        let skills;
        try { skills = JSON.parse(result.stdout); } catch { throw new Error('Expected JSON from opencode debug skill'); }
        const entries = skills.filter((item) => item.name === SKILL_NAME);
        const path = join(cwd, '.opencode', SKILL_DIR, 'SKILL.md');
        if (entries.length !== 1 || !entries[0].location || realpathSync(entries[0].location) !== realpathSync(path)) {
            throw new Error('OpenCode did not find the installed project skill exactly once');
        }
        return SKILL_NAME;
    });
}

// --- Report -------------------------------------------------------------------------------------
for (const { client, name, state, detail } of results) {
    console.log(`${state.padEnd(4)} ${client} · ${name}${detail ? ` — ${detail}` : ''}`);
}
for (const note of notes) console.log(`note ${note}`);
if (args.has('--keep')) console.log(`\nTemporary folders kept in ${temp}`);
else rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
const failed = results.filter(({ state }) => state === 'FAIL').length;
console.log(failed ? `\n${failed} platform check(s) failed.` : '\nPlatform checks for local use passed (skipped clients are listed above).');
process.exit(failed ? 1 : 0);
