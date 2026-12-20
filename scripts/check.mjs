#!/usr/bin/env node
// Static checks for the plugin source, its eval suite and its build. No network, no installs,
// no model calls: safe to run in CI. Exits 1 when any check reports a problem.
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, posix, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    CLIENTS, ICON, MARKETPLACE_NAME, REPOSITORY, ROOT, SHARED_PAYLOAD, SKILL_DIR, SKILL_NAME, build, isDirectory, isText, listFiles,
    jsonText, portableManifest, repositoryEntries,
    parseYaml, payloadFiles, readJson, readPayloadBytes, renderClient, sha256, splitFrontmatter, toPosix, treeDigest,
} from './lib.mjs';

// Codex quick_validate.py accepts exactly these SKILL.md frontmatter keys.
const SKILL_KEYS = new Set(['name', 'description', 'license', 'allowed-tools', 'metadata']);
const OPENAI_YAML_INTERFACE = new Set(['display_name', 'short_description', 'icon_small', 'icon_large', 'brand_color', 'default_prompt']);
const CLAUDE_MANIFEST_KEYS = new Set([
    '$schema', 'name', 'displayName', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords',
    'metadata', 'icon', 'documentationUrl', 'supportUrl', 'privacyPolicyUrl', 'termsOfServiceUrl', 'defaultEnabled',
    'engines', 'dependencies', 'network', 'userConfig', 'types', 'channels', 'skills', 'commands', 'agents', 'hooks',
    'mcpServers', 'lspServers', 'outputStyles', 'workflows', 'experimental',
]);
const CODEX_MANIFEST_KEYS = new Set([
    '$schema', 'name', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords', 'skills',
    'mcpServers', 'apps', 'hooks', 'onboardingSkill', 'interface',
]);
const CODEX_INTERFACE_KEYS = new Set([
    'displayName', 'shortDescription', 'longDescription', 'developerName', 'category', 'capabilities', 'websiteURL',
    'supportURL', 'privacyPolicyURL', 'termsOfServiceURL', 'defaultPrompt', 'brandColor', 'composerIcon', 'logo', 'screenshots',
]);
/** This plugin ships instructions only. Code that runs on install or in every session needs a deliberate change here. */
const FORBIDDEN_COMPONENTS = ['hooks', 'mcpServers', 'lspServers', 'apps', 'commands', 'agents', 'channels', 'userConfig'];
const SHARED_MANIFEST_FIELDS = ['name', 'version', 'description', 'author', 'homepage', 'repository', 'license', 'keywords'];

// bu-ble-cli, browser handoff v1. Keep these flags aligned with the CLI.
const CLI_FLAGS = {
    bundle: { '--out': true, '--json': false },
    check: { '--title': true, '--json': false },
    pack: { '--out': true, '--title': true, '--json': false },
    share: { '--title': true, '--json': false, '--no-open': false, '--timeout': true },
};
const DEV_ORIGIN = /^http:\/\/127\.0\.0\.1:(PORT|\d{4,5})$/;
const PACKAGE_RUNNERS = /\b(npm\s+(i|install|exec|x)\b|npx\b|pnpm\s+(dlx|add|install|i)\b|yarn\s+(dlx|add|global)\b|bunx\b|curl\b[^|]*\|\s*(ba|z)?sh\b|iwr\b[^|]*\|\s*iex\b)/;
const SKILL_URL = /^(https:\/\/bu-ble\.com(\/\S*)?|http:\/\/127\.0\.0\.1:PORT(\/\S*)?)$/;
/** The manual route. The plain home page doesn't lead a new visitor straight to Paste a page. */
const MAKE_URL = 'https://bu-ble.com/?make=1';
const HOME_URL = /^https:\/\/bu-ble\.com\/?$/;

/** The brand icon (the bu-ble web app's public/logo.png, copied unchanged). Change the file and this digest together. */
export const ICON_PNG = {
    width: 512,
    height: 512,
    sha256: '8c9d8d83b3d050220626188049cb9e15af57631ed71a6482cf12b969be9054f6',
};

/** The user guide ships inside the plugin, so it may not lean on files that stay in this source folder. */
const README_MIN_WORDS = 40;
const NOT_SHIPPED = /(^|[^\w.-])(scripts|dist|evals|test|node_modules)\/|DEVELOPMENT\.md|\bnode\s+scripts\b|\bnpm\s+(run|test)\b/;

// Claude Code plugin eval format (code.claude.com/docs/en/plugin-evals).
const PROMPT_KEYS = new Set(['schema_version', 'name', 'description', 'tags', 'plugins', 'runs', 'expected_outcome', 'model', 'max_turns', 'timeout_seconds', 'allowed_tools', 'disallowed_tools', 'append_system_prompt', 'env']);
const GRADER_KEYS = {
    common: ['type', 'weight', 'arm'],
    regex: ['pattern', 'flags', 'match', 'target'],
    tool_used: ['tool', 'input_match', 'min', 'max'],
    tool_order: ['before', 'after'],
    file_exists: ['path', 'exists'],
    llm: ['criteria', 'focus'],
    baseline: ['baseline_file', 'criteria'],
};
/** Eval runs get read-only tools only, so a case can never reach `bu-ble share` or write files. */
const EVAL_TOOLS = new Set(['Read', 'Glob', 'Grep', 'Skill']);
const EVAL_KINDS = ['activation', 'exclusion'];
const EVAL_LANGS = ['lang-en', 'lang-ko'];
const MIN_CASES_PER_GROUP = 3;

const PRIVATE_PATTERNS = [
    [/(^|[^A-Za-z0-9])[A-Za-z]:[\\/](?![\\/])/, 'an absolute Windows path'],
    [/(^|[\s"'(=])\/(Users|home|root)\//, 'an absolute home path'],
    [/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/, 'an email address'],
    [/(^|[^.\w-])(apps|packages|integrations)\/[a-z]/, 'a path into the bu-ble monorepo'],
    [/\.\.\//, 'a path that leaves its folder'],
    [/\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{8,}|\bghp_[A-Za-z0-9]{20,}|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'something that looks like a credential'],
];

const rel = (root, path) => toPosix(relative(root, path)) || '.';
const read = (path) => readFileSync(path, 'utf8');

function walkDirs(dir) {
    if (!isDirectory(dir)) return [];
    const out = [dir];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) out.push(...walkDirs(join(dir, entry.name)));
    }
    return out;
}

/** GitHub-style heading anchors, enough for the links the skill uses. */
const slug = (heading) => heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s/g, '-');

/** Inline code spans and fenced code lines from Markdown. */
function codeSpans(markdown) {
    const spans = [];
    let fence = null;
    for (const line of markdown.split('\n')) {
        const opener = line.match(/^\s*(`{3,}|~{3,})/);
        if (opener) {
            fence = fence && opener[1][0] === fence[0] && opener[1].length >= fence.length ? null : fence ?? opener[1];
            continue;
        }
        if (fence) spans.push(line.trim());
        else for (const match of line.matchAll(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g)) spans.push(match[2].trim());
    }
    return spans.filter(Boolean);
}

/** Markdown without fenced blocks and inline code: the text a reader is told to act on. */
function prose(markdown) {
    let fence = null;
    const lines = [];
    for (const line of markdown.split('\n')) {
        const opener = line.match(/^\s*(`{3,}|~{3,})/);
        if (opener) {
            fence = fence && opener[1][0] === fence[0] && opener[1].length >= fence.length ? null : fence ?? opener[1];
            continue;
        }
        if (!fence) lines.push(line.replace(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g, ' '));
    }
    return lines.join('\n');
}

const urls = (text) => [...text.matchAll(/\bhttps?:\/\/[^\s)`'"\]<>]+/g)].map(([url]) => url.replace(/[.,;:]+$/, ''));

/** What the person must hear before a public share. Both the skill and the user README say each of these. */
const REQUIRED_FACTS = [
    [/\bPops\b/, 'that a new bubble is listed on Pops'],
    [/can't undo|cannot undo/, "that a password set later can't undo the time the page was public"],
    [/WebRTC/, 'that both browsers need WebRTC'],
    [/IP address/, "that a direct connection can reveal the host's IP address"],
    [/180 seconds/, 'that the CLI waits up to 180 seconds by default'],
    [/confidential/i, 'that confidential material never goes to bu-ble'],
];

const factProblems = (file, text) => REQUIRED_FACTS.filter(([pattern]) => !pattern.test(text)).map(([, what]) => `${file} no longer says ${what}`);

/** Where a document sends people by hand: only to the page for making a bubble, never the plain home page. */
function manualRouteProblems(file, markdown) {
    const problems = [];
    if (!markdown.includes(MAKE_URL)) problems.push(`${file} must send people who share by hand to ${MAKE_URL}`);
    for (const url of urls(prose(markdown))) {
        if (HOME_URL.test(url)) problems.push(`${file} sends people to ${url}; use ${MAKE_URL}, because the plain home page doesn't lead a new visitor to Paste a page`);
    }
    return problems;
}

/** Split a command line on spaces, keeping "quoted values" together. */
const tokens = (command) => (command.match(/"[^"]*"|'[^']*'|\S+/g) ?? []);

export function checkSkill(root = ROOT) {
    const problems = [];
    const skillFiles = listFiles(root).filter((path) => !/^(dist|node_modules|\.git)\//.test(path) && basename(path) === 'SKILL.md');
    if (skillFiles.length !== 1 || skillFiles[0] !== `${SKILL_DIR}/SKILL.md`) {
        problems.push(`expected exactly one skill source at ${SKILL_DIR}/SKILL.md, found: ${skillFiles.join(', ') || 'none'}`);
    }
    const path = join(root, SKILL_DIR, 'SKILL.md');
    if (!existsSync(path)) return problems;
    const raw = read(path);
    if (raw.includes('\r')) problems.push('SKILL.md must use LF line endings (the Codex validator rejects CRLF frontmatter)');
    let parsed;
    try {
        parsed = splitFrontmatter(raw);
    } catch (error) {
        return [...problems, `SKILL.md frontmatter: ${error.message}`];
    }
    if (!parsed) return [...problems, 'SKILL.md has no --- frontmatter at the top'];
    const { data, body } = parsed;
    if (data.license !== 'MIT') problems.push('SKILL.md must declare the MIT license');
    for (const key of Object.keys(data)) if (!SKILL_KEYS.has(key)) problems.push(`SKILL.md frontmatter key "${key}" is not accepted by both clients`);
    if (data.name !== SKILL_NAME || basename(dirname(path)) !== SKILL_NAME) problems.push(`skill name and folder must both be "${SKILL_NAME}"`);
    if (typeof data.name !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(data.name) || data.name.length > 64) problems.push('skill name must be hyphen-case, at most 64 characters');
    const description = typeof data.description === 'string' ? data.description.trim() : '';
    if (!description) problems.push('description is missing');
    if (description.length > 1024) problems.push(`description is ${description.length} characters; the limit is 1024`);
    if (/[<>]/.test(description)) problems.push('description cannot contain angle brackets');
    if (!body.trim()) problems.push('SKILL.md has no instructions');
    if (/^\s{0,3}\[TODO:/m.test(body)) problems.push('SKILL.md contains a TODO placeholder');

    const anchors = new Set([...body.matchAll(/^#{1,6}\s+(.+)$/gm)].map((match) => slug(match[1])));
    for (const [, target] of body.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (target.startsWith('#')) {
            if (!anchors.has(target.slice(1))) problems.push(`link ${target} has no matching heading`);
        } else if (!/^[a-z]+:/.test(target)) {
            const file = resolve(dirname(path), target);
            if (!file.startsWith(resolve(root, SKILL_DIR) + sep) || !existsSync(file)) problems.push(`link ${target} does not point to a file inside the skill`);
        }
    }
    for (const file of listFiles(join(root, 'skills'))) {
        if (!isText(file)) continue;
        for (const url of urls(read(join(root, 'skills', file)))) {
            if (!SKILL_URL.test(url)) problems.push(`skills/${file} points to ${url}; the skill may only send people to https://bu-ble.com or the local test origin`);
        }
    }
    problems.push(...manualRouteProblems('SKILL.md', raw));
    problems.push(...factProblems('SKILL.md', body));
    for (const [pattern, what] of [[/Vercel/, 'Vercel'], [/confidential/i, 'confidential material']]) {
        if (!pattern.test(description)) problems.push(`the description no longer excludes ${what}`);
    }
    return problems;
}

export function checkReadme(root = ROOT) {
    const path = join(root, 'README.md');
    if (!existsSync(path)) return ['README.md is missing; both builds ship it as the user guide'];
    const raw = read(path).replace(/\r\n/g, '\n');
    const problems = [];
    if (!/^# \S/.test(raw)) problems.push('README.md must start with a "# " title');
    const words = prose(raw).match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [];
    if (words.length < README_MIN_WORDS) problems.push(`README.md has ${words.length} words of text; the plugin directory expects at least ${README_MIN_WORDS}`);
    for (const url of urls(raw)) {
        if (!SKILL_URL.test(url)) problems.push(`README.md points to ${url}; the user guide may only send people to https://bu-ble.com or the local test origin`);
    }
    problems.push(...manualRouteProblems('README.md', raw));
    problems.push(...factProblems('README.md', raw));
    const shipped = new Set([...SHARED_PAYLOAD, ...Object.values(CLIENTS).map(({ manifest }) => manifest)]);
    for (const [, target] of raw.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^[a-z]+:/.test(target) || target.startsWith('#')) continue;
        const file = posix.normalize(target.split('#')[0]);
        if (!shipped.has(file)) problems.push(`README.md links to ${target}, which doesn't ship in the plugin`);
    }
    for (const line of raw.split('\n')) {
        if (NOT_SHIPPED.test(line)) problems.push(`README.md refers to something that stays in the source folder: "${line.trim()}"`);
        if (PACKAGE_RUNNERS.test(line)) problems.push(`README.md installs or runs a package: "${line.trim()}"`);
    }
    return problems;
}

/** The width and height from a PNG's IHDR chunk, or null if the bytes are not a whole PNG. */
export function pngSize(bytes) {
    const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const end = Buffer.from([0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82]);
    if (bytes.length < 45 || !bytes.subarray(0, 8).equals(signature) || bytes.readUInt32BE(8) !== 13 ||
        bytes.toString('latin1', 12, 16) !== 'IHDR' || !bytes.subarray(-12).equals(end)) {
        return null;
    }
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

export function checkIcon(root = ROOT) {
    const problems = [];
    const path = join(root, ICON);
    if (!existsSync(path)) return [`${ICON} is missing`];
    const bytes = readFileSync(path);
    const size = pngSize(bytes);
    if (!size) problems.push(`${ICON} is not a complete PNG file`);
    else if (size.width !== ICON_PNG.width || size.height !== ICON_PNG.height) problems.push(`${ICON} is ${size.width} x ${size.height}; the brand icon is ${ICON_PNG.width} x ${ICON_PNG.height}`);
    if (sha256(bytes) !== ICON_PNG.sha256) problems.push(`${ICON} is not the pinned bu-ble brand icon; change the file and ICON_PNG.sha256 together`);

    const wanted = `./${ICON}`;
    const refs = [];
    try {
        const claude = readJson(join(root, CLIENTS['claude-code'].manifest));
        refs.push([`${CLIENTS['claude-code'].manifest} icon`, claude.icon]);
        const codex = readJson(join(root, CLIENTS.codex.manifest));
        refs.push([`${CLIENTS.codex.manifest} interface.composerIcon`, codex.interface?.composerIcon]);
        refs.push([`${CLIENTS.codex.manifest} interface.logo`, codex.interface?.logo]);
    } catch (error) {
        return [...problems, `manifest: ${error.message}`];
    }
    for (const [where, value] of refs) if (value !== wanted) problems.push(`${where} must be "${wanted}" (is ${JSON.stringify(value)})`);
    try {
        const ui = parseYaml(read(join(root, SKILL_DIR, 'agents', 'openai.yaml'))).interface ?? {};
        const inSkill = `./${posix.relative(SKILL_DIR, ICON)}`;
        for (const key of ['icon_small', 'icon_large']) if (ui[key] !== inSkill) problems.push(`openai.yaml ${key} must be "${inSkill}", relative to the skill folder (is ${JSON.stringify(ui[key])})`);
    } catch (error) {
        problems.push(`openai.yaml: ${error.message}`);
    }
    return problems;
}

export function checkSkillCommands(root = ROOT) {
    const problems = [];
    const path = join(root, SKILL_DIR, 'SKILL.md');
    if (!existsSync(path)) return ['SKILL.md is missing'];
    const seen = new Set();
    for (const span of codeSpans(read(path))) {
        if (PACKAGE_RUNNERS.test(span)) problems.push(`\`${span}\` installs or runs a package; the CLI must come from a trusted local installation`);
        const words = tokens(span);
        const env = [];
        while (words.length && /^[A-Z_][A-Z0-9_]*=/.test(words[0])) env.push(words.shift());
        for (const assignment of env) {
            const [name, ...value] = assignment.split('=');
            if (name !== 'BUBLE_DEV_ORIGIN') problems.push(`\`${span}\` sets ${name}; only BUBLE_DEV_ORIGIN is part of the CLI contract`);
            else if (!DEV_ORIGIN.test(value.join('='))) problems.push(`\`${span}\`: BUBLE_DEV_ORIGIN must be http://127.0.0.1 with an explicit port`);
        }
        if (words[0] !== 'bu-ble') continue;
        const [, sub, ...args] = words;
        if (sub === undefined || (sub === '--help' && args.length === 0)) continue;
        const flags = CLI_FLAGS[sub];
        if (!flags) {
            problems.push(`\`${span}\` uses "bu-ble ${sub}", which the CLI v1 contract does not define`);
            continue;
        }
        const used = new Set();
        for (let index = 0; index < args.length; index++) {
            const arg = args[index];
            if (!arg.startsWith('--')) continue;
            if (!Object.hasOwn(flags, arg)) {
                problems.push(`\`${span}\`: "${arg}" is not a flag of "bu-ble ${sub}"`);
                continue;
            }
            used.add(arg);
            if (flags[arg] && (index + 1 >= args.length || args[index + 1].startsWith('--'))) problems.push(`\`${span}\`: "${arg}" needs a value`);
            if (flags[arg]) index++;
        }
        if ((sub === 'pack' || sub === 'bundle') && !used.has('--out')) problems.push(`\`${span}\`: "bu-ble ${sub}" needs --out`);
        if (used.has('--json')) seen.add(sub);
    }
    for (const sub of ['bundle', 'check', 'share']) if (!seen.has(sub)) problems.push(`the skill never runs "bu-ble ${sub} ... --json", so results would not be machine-readable`);
    return problems;
}

export function checkOpenAiYaml(root = ROOT) {
    const problems = [];
    const path = join(root, SKILL_DIR, 'agents', 'openai.yaml');
    if (!existsSync(path)) return [`${SKILL_DIR}/agents/openai.yaml is missing`];
    const raw = read(path);
    let data;
    try {
        data = parseYaml(raw);
    } catch (error) {
        return [`openai.yaml: ${error.message}`];
    }
    for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
        const match = line.match(/^\s*[A-Za-z_]+:\s+(.+)$/);
        if (match && !/^"(?:[^"\\]|\\.)*"$/.test(match[1]) && !/^(true|false|-?\d+(\.\d+)?)$/.test(match[1])) {
            problems.push(`openai.yaml: quote the string value in "${line.trim()}"`);
        }
    }
    for (const key of Object.keys(data)) if (!['interface', 'policy', 'dependencies'].includes(key)) problems.push(`openai.yaml: unknown top-level key "${key}"`);
    const ui = data.interface ?? {};
    for (const key of Object.keys(ui)) if (!OPENAI_YAML_INTERFACE.has(key)) problems.push(`openai.yaml: unknown interface key "${key}"`);
    const short = ui.short_description ?? '';
    if (short.length < 25 || short.length > 64) problems.push(`openai.yaml: short_description must be 25-64 characters (is ${short.length})`);
    if (!ui.display_name) problems.push('openai.yaml: display_name is missing');
    if (!String(ui.default_prompt ?? '').includes(`$${SKILL_NAME}`)) problems.push(`openai.yaml: default_prompt must mention $${SKILL_NAME}`);
    if (data.policy?.allow_implicit_invocation === false) problems.push('openai.yaml: implicit invocation must stay enabled so the skill is discovered without being named');
    if (data.dependencies) problems.push('openai.yaml: this skill declares no tool dependencies; the bu-ble CLI is a local prerequisite');
    return problems;
}

function manifestPaths(value, out = []) {
    if (typeof value === 'string' && value.startsWith('./')) out.push(value);
    else if (Array.isArray(value)) value.forEach((item) => manifestPaths(item, out));
    else if (value && typeof value === 'object') Object.values(value).forEach((item) => manifestPaths(item, out));
    return out;
}

export function checkManifests(root = ROOT) {
    const problems = [];
    const manifests = {};
    for (const [client, { manifest }] of Object.entries(CLIENTS)) {
        try {
            manifests[client] = readJson(join(root, manifest));
        } catch (error) {
            problems.push(`${manifest}: ${error.message}`);
        }
    }
    if (problems.length) return problems;
    const { codex, 'claude-code': claude } = manifests;
    for (const field of SHARED_MANIFEST_FIELDS) {
        if (JSON.stringify(codex[field]) !== JSON.stringify(claude[field])) problems.push(`"${field}" differs between ${CLIENTS.codex.manifest} and ${CLIENTS['claude-code'].manifest}`);
    }
    const name = claude.name;
    if (claude.license !== 'MIT') problems.push('The plugin manifests must declare the MIT license');
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name ?? '')) problems.push('plugin name must be kebab-case');
    if (/^(claude|anthropic|anthropics|cc-plugin)(-|$)|^claude-code$|official/.test(name ?? '')) problems.push('plugin name reads as an official Anthropic plugin');
    if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(claude.version ?? '')) problems.push('version must be semantic, like 0.1.0');
    for (const key of Object.keys(claude)) if (!CLAUDE_MANIFEST_KEYS.has(key)) problems.push(`${CLIENTS['claude-code'].manifest}: unknown field "${key}"`);
    for (const key of Object.keys(codex)) if (!CODEX_MANIFEST_KEYS.has(key)) problems.push(`${CLIENTS.codex.manifest}: unknown field "${key}"`);
    for (const key of Object.keys(codex.interface ?? {})) if (!CODEX_INTERFACE_KEYS.has(key)) problems.push(`${CLIENTS.codex.manifest}: unknown interface field "${key}"`);
    const subtitle = codex.interface?.shortDescription;
    if (typeof subtitle !== 'string' || !subtitle.trim() || [...subtitle].length > 30) problems.push('The listing subtitle must be 1 to 30 characters');
    for (const field of ['websiteURL', 'supportURL']) {
        const value = codex.interface?.[field];
        if (!URL.canParse(value) || new URL(value).protocol !== 'https:') problems.push(`${field} must be an absolute HTTPS URL`);
    }
    for (const [client, manifest] of Object.entries(manifests)) {
        for (const key of FORBIDDEN_COMPONENTS) if (key in manifest) problems.push(`${CLIENTS[client].manifest}: "${key}" adds code or tools to the plugin; this plugin ships the skill only`);
        for (const path of manifestPaths(manifest)) {
            const full = resolve(root, path);
            if (path.includes('..') || !(full === resolve(root) || full.startsWith(resolve(root) + sep))) problems.push(`${CLIENTS[client].manifest}: ${path} leaves the plugin folder`);
            else if (!existsSync(full)) problems.push(`${CLIENTS[client].manifest}: ${path} does not exist`);
        }
    }
    for (const forbidden of FORBIDDEN_COMPONENTS) {
        const folder = { hooks: 'hooks', commands: 'commands', agents: 'agents' }[forbidden];
        if (folder && isDirectory(join(root, folder))) problems.push(`${folder}/ would be loaded as a plugin component; this plugin ships the skill only`);
    }
    if (isDirectory(join(root, 'bin'))) problems.push('bin/ would be loaded as a plugin component; this plugin ships the skill only');
    for (const file of ['.mcp.json', 'mcp.json', '.app.json', '.lsp.json']) {
        if (existsSync(join(root, file))) problems.push(`${file} at the plugin root would change what the clients load`);
    }
    const portable = join(root, 'plugin.json');
    if (!existsSync(portable) || read(portable) !== jsonText(portableManifest(codex))) {
        problems.push('plugin.json at the plugin root must match the portable manifest. Run npm run sync.');
    }
    if (codex.skills !== './skills/') problems.push(`${CLIENTS.codex.manifest}: "skills" must be "./skills/"`);
    if (codex.onboardingSkill !== `./${SKILL_DIR}/SKILL.md`) problems.push(`${CLIENTS.codex.manifest}: onboardingSkill must point to ./${SKILL_DIR}/SKILL.md`);
    const prompts = codex.interface?.defaultPrompt;
    if (!Array.isArray(prompts) || !prompts.length || prompts.some((prompt) => typeof prompt !== 'string' || !prompt.trim())) problems.push(`${CLIENTS.codex.manifest}: interface.defaultPrompt must be a list of prompts`);
    if (existsSync(join(root, 'package.json')) && readJson(join(root, 'package.json')).version) problems.push('package.json must not carry a version; the manifests own it');
    return problems;
}

export function checkPayload(root = ROOT) {
    const problems = [];
    for (const file of listFiles(join(root, 'skills')).map((path) => `skills/${path}`)) {
        if (!SHARED_PAYLOAD.includes(file)) problems.push(`${file} is not in SHARED_PAYLOAD (scripts/lib.mjs), so it would not ship; add it there on purpose or remove it`);
    }
    for (const file of SHARED_PAYLOAD) if (!existsSync(join(root, file))) problems.push(`${file} is listed in SHARED_PAYLOAD but missing`);
    if (problems.length) return problems;
    const license = read(join(root, 'LICENSE'));
    if (!license.startsWith('MIT License\n') || !license.includes('Permission is hereby granted') || !license.includes('THE SOFTWARE IS PROVIDED "AS IS"')) {
        problems.push('LICENSE must contain the MIT license notice');
    }
    if (read(join(root, SKILL_DIR, 'LICENSE')) !== license) problems.push('The standalone skill LICENSE must match the plugin LICENSE');
    for (const client of Object.keys(CLIENTS)) {
        let files;
        try {
            files = renderClient(client, root);
        } catch (error) {
            problems.push(`${client}: ${error.message}`);
            continue;
        }
        const other = Object.entries(CLIENTS).find(([name]) => name !== client)[1].manifest;
        for (const [path, bytes] of Object.entries(files)) {
            const inside = path.replace(/^plugins\/[^/]+\//, '');
            const allowed = path === CLIENTS[client].marketplace || payloadFiles(client).includes(inside);
            if (!allowed) problems.push(`${client}: ${path} is not part of an installable plugin`);
            if (inside === other) problems.push(`${client}: ships the other client's manifest ${other}`);
            // Binary files are verified by their pinned digest instead (checkIcon).
            if (!isText(path)) continue;
            const text = bytes.toString('utf8');
            for (const [pattern, what] of PRIVATE_PATTERNS) {
                if (pattern.test(text)) problems.push(`${client}: ${path} contains ${what}`);
            }
        }
    }
    return problems;
}

function graderProblems(where, file, data) {
    const problems = [];
    const allowed = new Set([...GRADER_KEYS.common, ...(GRADER_KEYS[data.type] ?? [])]);
    if (!GRADER_KEYS[data.type] || data.type === 'common') problems.push(`${where}/${file}: unknown grader type "${data.type}"`);
    for (const key of Object.keys(data)) if (!allowed.has(key)) problems.push(`${where}/${file}: "${key}" is not a ${data.type} grader option`);
    if (data.arm !== undefined && !['with-only', 'both'].includes(data.arm)) problems.push(`${where}/${file}: arm must be with-only or both`);
    return problems;
}

export function checkEvals(root = ROOT) {
    if (root === ROOT) root = REPOSITORY;
    const problems = [];
    const evalRoot = join(root, 'evals');
    const cases = walkDirs(evalRoot).filter((dir) => existsSync(join(dir, 'prompt.md')) || existsSync(join(dir, 'case.yaml')));
    if (!cases.length) return ['evals/ has no cases'];
    const counts = {};
    const names = new Set();
    for (const dir of cases) {
        const where = rel(root, dir);
        if (cases.some((other) => other !== dir && dir.startsWith(other + sep))) problems.push(`${where} is nested inside another case`);
        if (existsSync(join(dir, 'case.yaml'))) problems.push(`${where}: use prompt.md frontmatter; case.yaml is not checked here`);
        const name = basename(dir);
        if (names.has(name)) problems.push(`${where}: case name "${name}" is used twice`);
        names.add(name);
        let parsed;
        try {
            parsed = splitFrontmatter(read(join(dir, 'prompt.md')).replace(/\r\n/g, '\n'));
        } catch (error) {
            problems.push(`${where}/prompt.md: ${error.message}`);
            continue;
        }
        if (!parsed) {
            problems.push(`${where}/prompt.md has no frontmatter`);
            continue;
        }
        const { data, body } = parsed;
        if (!body.trim()) problems.push(`${where}/prompt.md has no prompt`);
        for (const key of Object.keys(data)) if (!PROMPT_KEYS.has(key)) problems.push(`${where}/prompt.md: unknown field "${key}"`);
        for (const tool of data.allowed_tools ?? []) if (!EVAL_TOOLS.has(tool)) problems.push(`${where}: "${tool}" is not a read-only tool; eval runs must not be able to share or write`);
        const tags = Array.isArray(data.tags) ? data.tags : [];
        const kind = EVAL_KINDS.filter((tag) => tags.includes(tag));
        const lang = EVAL_LANGS.filter((tag) => tags.includes(tag));
        if (kind.length !== 1) problems.push(`${where}: tag it with exactly one of ${EVAL_KINDS.join(', ')}`);
        if (lang.length !== 1) problems.push(`${where}: tag it with exactly one of ${EVAL_LANGS.join(', ')}`);
        if (lang[0] === 'lang-ko' && !/[\u3131-\uD79D]/.test(body)) problems.push(`${where}: a lang-ko case needs a Korean prompt`);
        if (kind.length === 1 && lang.length === 1) counts[`${kind[0]} ${lang[0]}`] = (counts[`${kind[0]} ${lang[0]}`] ?? 0) + 1;
        for (const [pattern, what] of PRIVATE_PATTERNS) if (pattern.test(body)) problems.push(`${where}/prompt.md contains ${what}`);

        const graderDir = join(dir, 'graders');
        const graderFiles = isDirectory(graderDir) ? readdirSync(graderDir).filter((file) => file.endsWith('.md')).sort() : [];
        if (!graderFiles.length) problems.push(`${where}: a case needs at least one grader in graders/`);
        const graders = [];
        for (const file of graderFiles) {
            let grader;
            try {
                grader = splitFrontmatter(read(join(graderDir, file)).replace(/\r\n/g, '\n'));
            } catch (error) {
                problems.push(`${where}/graders/${file}: ${error.message}`);
                continue;
            }
            if (!grader) {
                problems.push(`${where}/graders/${file} has no frontmatter`);
                continue;
            }
            problems.push(...graderProblems(where, `graders/${file}`, grader.data));
            if (grader.data.type === 'llm' && !grader.body.trim() && !grader.data.criteria) problems.push(`${where}/graders/${file}: an llm grader needs criteria`);
            graders.push(grader.data);
        }
        const skillGraders = graders.filter((grader) => grader.type === 'tool_used' && grader.tool === 'Skill' && String(grader.input_match ?? '').includes(SKILL_NAME));
        if (kind[0] === 'activation' && !skillGraders.some((grader) => (grader.min ?? 1) >= 1 && grader.max !== 0)) {
            problems.push(`${where}: an activation case needs a tool_used Skill grader for ${SKILL_NAME} with min of at least 1`);
        }
        if (kind[0] === 'exclusion' && !skillGraders.some((grader) => grader.min === 0 && grader.max === 0 && grader.arm === 'both')) {
            problems.push(`${where}: an exclusion case needs a tool_used Skill grader for ${SKILL_NAME} with min: 0, max: 0 and arm: both`);
        }
    }
    for (const kind of EVAL_KINDS) {
        for (const lang of EVAL_LANGS) {
            const count = counts[`${kind} ${lang}`] ?? 0;
            if (count < MIN_CASES_PER_GROUP) problems.push(`evals: ${count} ${kind} case(s) tagged ${lang}; at least ${MIN_CASES_PER_GROUP} are needed`);
        }
    }
    return problems;
}

export function checkBuild(root = ROOT) {
    const problems = [];
    const temps = [0, 1].map(() => mkdtempSync(join(tmpdir(), 'bu-ble-plugin-')));
    try {
        const [first, second] = temps.map((dir) => build(join(dir, 'out'), root));
        for (const client of Object.keys(CLIENTS)) {
            if (first[client] !== second[client]) problems.push(`${client}: two builds of the same source differ`);
            const out = join(temps[0], 'out', client);
            const manifest = readJson(join(root, CLIENTS[client].manifest));
            const pluginDir = join(out, 'plugins', manifest.name);
            const market = readJson(join(out, CLIENTS[client].marketplace));
            const entry = market.plugins?.[0];
            if (market.name !== MARKETPLACE_NAME || market.plugins?.length !== 1) problems.push(`${client}: marketplace must list one plugin under ${MARKETPLACE_NAME}`);
            if (entry?.name !== manifest.name) problems.push(`${client}: marketplace entry name must equal the manifest name "${manifest.name}"`);
            const source = typeof entry?.source === 'string' ? entry.source : entry?.source?.path;
            if (source !== `./plugins/${manifest.name}` || !isDirectory(join(out, source ?? ''))) problems.push(`${client}: marketplace source must be ./plugins/${manifest.name} and exist`);
            if (client === 'codex' && (!entry?.policy?.installation || !entry?.policy?.authentication || !entry?.category)) problems.push('codex: marketplace entry needs policy.installation, policy.authentication and category');
            if (client === 'claude-code' && (!market.owner?.name || 'version' in (entry ?? {}))) problems.push('claude-code: marketplace needs owner.name and leaves version to plugin.json');
            const shipped = listFiles(pluginDir);
            if (JSON.stringify(shipped) !== JSON.stringify(payloadFiles(client))) problems.push(`${client}: the plugin holds ${shipped.join(', ')}; expected exactly ${payloadFiles(client).join(', ')}`);
            for (const file of payloadFiles(client)) {
                const built = join(pluginDir, file);
                if (client === 'codex' && file === 'plugin.json') {
                    const portable = readJson(built);
                    const extension = portable.extensions?.['com.openai'];
                    if (portable.name !== manifest.name || portable.version !== manifest.version ||
                        extension?.onboardingSkill !== manifest.onboardingSkill ||
                        JSON.stringify(extension?.interface) !== JSON.stringify(manifest.interface)) {
                        problems.push('codex: portable manifest and compatibility metadata disagree');
                    }
                    continue;
                }
                if (!existsSync(built) || !readPayloadBytes(join(root, file)).equals(readFileSync(built))) problems.push(`${client}: ${file} differs from the source`);
            }
        }
        const openCode = join(temps[0], 'out', 'opencode');
        const expected = ['LICENSE', 'SKILL.md'].map((name) => `.opencode/${SKILL_DIR}/${name}`);
        if (first.opencode !== second.opencode || JSON.stringify(listFiles(openCode)) !== JSON.stringify(expected)) {
            problems.push('opencode: expected one reproducible project skill with its license');
        }
        const distDir = join(root === ROOT ? REPOSITORY : root, 'dist');
        if (isDirectory(distDir)) {
            for (const client of Object.keys(first)) {
                if (treeDigest(join(distDir, client)).digest !== first[client]) problems.push(`dist/${client} is out of date; run node scripts/build.mjs`);
            }
        }
    } catch (error) {
        problems.push(`build failed: ${error.message}`);
    } finally {
        temps.forEach((dir) => rmSync(dir, { recursive: true, force: true }));
    }
    return problems;
}

/** Both Git clients install directly from the checked-in folders. */
export function checkRepository(repository = REPOSITORY) {
    const root = join(repository, 'plugins', 'bu-ble');
    const problems = [];
    const allowed = new Set([...payloadFiles('codex'), ...payloadFiles('claude-code')]);
    for (const file of listFiles(root)) {
        if (!allowed.has(file)) problems.push(`Unexpected file in the installable Git plugin: ${file}`);
    }
    try {
        for (const [path, expected] of Object.entries(repositoryEntries(root))) {
            const file = join(repository, path);
            if (!existsSync(file) || read(file) !== expected) problems.push(`${path} is out of date. Run npm run sync.`);
        }
    } catch (error) {
        problems.push(error.message);
    }
    return problems;
}

export const CHECKS = [
    ['skill', checkSkill],
    ['skill commands match the CLI contract', checkSkillCommands],
    ['openai.yaml', checkOpenAiYaml],
    ['manifests', checkManifests],
    ['brand icon', checkIcon],
    ['user README', checkReadme],
    ['installable payload', checkPayload],
    ['eval suite', checkEvals],
    ['deterministic build', checkBuild],
];

export function runChecks(root = ROOT) {
    const checks = CHECKS.map(([name, check]) => ({ name, problems: check(root) }));
    if (root === ROOT) checks.push({ name: 'Git marketplace entries and contents', problems: checkRepository() });
    return checks;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const results = runChecks(ROOT);
    for (const { name, problems } of results) {
        console.log(`${problems.length ? 'FAIL' : 'ok  '} ${name}`);
        for (const problem of problems) console.log(`     - ${problem}`);
    }
    const failed = results.filter(({ problems }) => problems.length).length;
    console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.');
    process.exit(failed ? 1 : 0);
}
