// Shared helpers for the build, the checks and the tests. Node built-ins only.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = join(REPOSITORY, 'plugins', 'bu-ble');
export const MARKETPLACE_NAME = 'bu-ble-plugins';
export const SKILL_NAME = 'share-web-app';
export const SKILL_DIR = `skills/${SKILL_NAME}`;

/** Each client gets its own marketplace root under dist/, holding one copy of the plugin. */
export const CLIENTS = {
    codex: {
        manifest: '.codex-plugin/plugin.json',
        marketplace: '.agents/plugins/marketplace.json',
    },
    'claude-code': {
        manifest: '.claude-plugin/plugin.json',
        marketplace: '.claude-plugin/marketplace.json',
    },
};

const TEXT_EXTENSIONS = new Set(['.md', '.json', '.yaml', '.yml', '.txt']);

export const toPosix = (path) => path.split(sep).join('/');

/** Every file below `dir`, as sorted POSIX paths relative to `dir`. */
export function listFiles(dir, base = dir) {
    if (!existsSync(dir)) return [];
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...listFiles(full, base));
        else if (entry.isFile()) out.push(toPosix(relative(base, full)));
        else throw new Error(`Unsupported file type (links are not packaged): ${toPosix(relative(base, full))}`);
    }
    return out.sort();
}

export const isText = (path) => basename(path) === 'LICENSE' || TEXT_EXTENSIONS.has(path.slice(path.lastIndexOf('.')).toLowerCase());

/** File bytes with CRLF turned into LF for text files, so builds match on every OS and checkout. */
export function readPayloadBytes(path) {
    const bytes = readFileSync(path);
    if (!isText(path)) return bytes;
    return Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'), 'utf8');
}

export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const jsonText = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** The brand icon: one copy inside the skill, so a skill copied on its own keeps it too. */
export const ICON = `${SKILL_DIR}/assets/logo.png`;

/**
 * Every file both clients install besides their own manifest. Nothing else ships: a new file
 * under skills/ fails the checks until it is added here on purpose.
 */
export const SHARED_PAYLOAD = [
    'LICENSE', 'README.md', `${SKILL_DIR}/LICENSE`, `${SKILL_DIR}/SKILL.md`, `${SKILL_DIR}/agents/openai.yaml`, ICON,
];

/** Files installed for each client, including Codex's generated portable manifest. */
export function payloadFiles(client) {
    return [CLIENTS[client].manifest, ...SHARED_PAYLOAD, ...(client === 'codex' ? ['plugin.json'] : [])].sort();
}

/** Keep one source of truth for versions, icons, prompts and onboarding. */
export function portableManifest(manifest) {
    const { name, version, description, author, homepage, repository, license, keywords } = manifest;
    return {
        $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
        name, version, description, author, homepage, repository, license, keywords,
        extensions: {
            'com.openai': { onboardingSkill: manifest.onboardingSkill, interface: manifest.interface },
        },
    };
}

export function marketplaceFor(client, root = ROOT) {
    const manifest = readJson(join(root, CLIENTS[client].manifest));
    if (client === 'codex') {
        return {
            name: MARKETPLACE_NAME,
            interface: { displayName: 'bu-ble plugins' },
            plugins: [
                {
                    name: manifest.name,
                    source: { source: 'local', path: `./plugins/${manifest.name}` },
                    policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
                    category: manifest.interface?.category ?? 'Productivity',
                },
            ],
        };
    }
    return {
        name: MARKETPLACE_NAME,
        owner: { name: manifest.author?.name ?? manifest.name },
        description: 'Share a single HTML page from your browser with bu-ble.',
        plugins: [
            {
                name: manifest.name,
                source: `./plugins/${manifest.name}`,
                description: manifest.description,
                category: 'productivity',
            },
        ],
    };
}

/** The files of one client's marketplace as { path: bytes }, before anything is written. */
export function renderClient(client, root = ROOT) {
    const manifest = readJson(join(root, CLIENTS[client].manifest));
    const files = { [CLIENTS[client].marketplace]: Buffer.from(jsonText(marketplaceFor(client, root)), 'utf8') };
    for (const path of payloadFiles(client)) {
        files[`plugins/${manifest.name}/${path}`] = path === 'plugin.json'
            ? Buffer.from(jsonText(portableManifest(manifest)), 'utf8')
            : readPayloadBytes(join(root, path));
    }
    return files;
}

/** Files a Git checkout needs so both clients can install without a build. */
export function repositoryEntries(root = ROOT) {
    const entries = {};
    for (const [name, client] of Object.entries(CLIENTS)) {
        entries[client.marketplace] = jsonText(marketplaceFor(name, root));
    }
    entries['plugins/bu-ble/plugin.json'] = jsonText(portableManifest(readJson(join(root, CLIENTS.codex.manifest))));
    // Git installs and standalone skill copies both need the full notice.
    const license = readPayloadBytes(join(root, '..', '..', 'LICENSE')).toString('utf8');
    entries['plugins/bu-ble/LICENSE'] = license;
    entries[`plugins/bu-ble/${SKILL_DIR}/LICENSE`] = license;
    return entries;
}

function assertDisposable(outDir) {
    const target = resolve(outDir);
    if (target === resolve(REPOSITORY, 'dist')) return target;
    const temp = resolve(tmpdir());
    if (target.startsWith(temp + sep) && relative(temp, target).split(sep)[0].startsWith('bu-ble-plugin-')) return target;
    throw new Error(`Refusing to replace ${target}: builds go to ${resolve(REPOSITORY, 'dist')} or a bu-ble-plugin-* temporary folder.`);
}

/** OpenCode loads a project skill directly. No hooks, client configuration or marketplace. */
export function installOpenCode(project, root = ROOT) {
    if (!statSync(project).isDirectory()) throw new Error('Choose an existing project directory.');
    const files = ['LICENSE', 'SKILL.md'].map((file) => [file, readPayloadBytes(join(root, SKILL_DIR, file))]);
    for (const source of ['.agents', '.claude', '.opencode']) {
        const path = join(project, source, SKILL_DIR);
        if (existsSync(path) || existsSync(path + '.md')) throw new Error(`Skill already present under ${source}/skills. Check the existing copy before installing.`);
    }
    let parent = project;
    for (const folder of ['.opencode', 'skills']) {
        parent = join(parent, folder);
        if (!lstatSync(parent, { throwIfNoEntry: false })) mkdirSync(parent);
        if (!lstatSync(parent).isDirectory()) throw new Error(`Expected a real directory at ${parent}`);
    }
    const target = join(parent, SKILL_NAME);
    mkdirSync(target);
    for (const [file, bytes] of files) writeFileSync(join(target, file), bytes, { flag: 'wx' });
    return target;
}

/** Replace `outDir` with a fresh build for every client. Returns { client: digest }. */
export function build(outDir = join(REPOSITORY, 'dist'), root = ROOT) {
    const target = assertDisposable(outDir);
    rmSync(target, { recursive: true, force: true });
    const digests = {};
    for (const client of Object.keys(CLIENTS)) {
        const files = renderClient(client, root);
        for (const [path, bytes] of Object.entries(files)) {
            const full = join(target, client, path);
            mkdirSync(dirname(full), { recursive: true });
            writeFileSync(full, bytes);
        }
        digests[client] = treeDigest(join(target, client)).digest;
    }
    const project = join(target, 'opencode');
    mkdirSync(project);
    installOpenCode(project, root);
    digests.opencode = treeDigest(project).digest;
    return digests;
}

/** A digest over sorted relative paths and file hashes; identical trees give identical digests. */
export function treeDigest(dir) {
    const files = listFiles(dir).map((path) => ({ path, sha256: sha256(readFileSync(join(dir, path))) }));
    const digest = sha256(files.map(({ path, sha256: hash }) => `${hash}  ${path}\n`).join(''));
    return { files, digest };
}

export const isDirectory = (path) => existsSync(path) && statSync(path).isDirectory();

// ---------------------------------------------------------------------------------------------
// A deliberately small YAML reader for the files this plugin owns: nested maps by indentation,
// quoted or plain scalars, numbers, booleans and one-line [flow, lists]. Anything else is an
// error, which keeps the files inside a subset every client parses the same way.

export function parseYaml(text) {
    const root = {};
    const stack = [{ indent: -1, value: root }];
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    lines.forEach((line, index) => {
        if (!line.trim() || line.trimStart().startsWith('#')) return;
        const lead = line.match(/^[ \t]*/)[0];
        if (lead.includes('\t')) throw new Error(`line ${index + 1}: indent with spaces, not tabs`);
        const match = line.slice(lead.length).match(/^([A-Za-z0-9_-]+):(?:[ ]+(.*))?$/);
        if (!match) throw new Error(`line ${index + 1}: unsupported YAML "${line.trim()}"`);
        while (lead.length <= stack[stack.length - 1].indent) stack.pop();
        const parent = stack[stack.length - 1].value;
        const [, key, rest] = match;
        if (Object.hasOwn(parent, key)) throw new Error(`line ${index + 1}: duplicate key "${key}"`);
        if (rest === undefined || rest.trim() === '') {
            parent[key] = {};
            stack.push({ indent: lead.length, value: parent[key] });
        } else {
            parent[key] = parseScalar(rest.trim(), index + 1);
        }
    });
    return root;
}

export function parseScalar(raw, line = 0) {
    if (raw.startsWith('"')) {
        if (!/^"(?:[^"\\]|\\.)*"$/.test(raw)) throw new Error(`line ${line}: malformed double-quoted string`);
        return JSON.parse(raw);
    }
    if (raw.startsWith("'")) {
        if (!/^'(?:[^']|'')*'$/.test(raw)) throw new Error(`line ${line}: malformed single-quoted string`);
        return raw.slice(1, -1).replace(/''/g, "'");
    }
    if (raw.startsWith('[')) {
        if (!raw.endsWith(']')) throw new Error(`line ${line}: lists must open and close on one line`);
        const inner = raw.slice(1, -1).trim();
        if (!inner) return [];
        const items = inner.match(/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,]+/g) ?? [];
        return items.map((item) => parseScalar(item.trim(), line));
    }
    if (raw === 'true' || raw === 'false') return raw === 'true';
    if (/^-?\d+(?:\.\d+)?$/.test(raw)) return Number(raw);
    if (/[{}&*!|>%@`]/.test(raw[0]) || raw.includes(': ') || raw.includes(' #')) {
        throw new Error(`line ${line}: quote the value "${raw}"`);
    }
    return raw;
}

/** Split `---` frontmatter from a Markdown file. Requires LF line endings, as the Codex validator does. */
export function splitFrontmatter(text) {
    const match = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
    if (!match) return null;
    return { data: parseYaml(match[1]), body: text.slice(match[0].length) };
}
