#!/usr/bin/env node
// Builds two marketplaces and a project skill from the single plugin source:
//   dist/codex/        .agents/plugins/marketplace.json + plugins/bu-ble/ (.codex-plugin manifest)
//   dist/claude-code/  .claude-plugin/marketplace.json  + plugins/bu-ble/ (.claude-plugin manifest)
//   dist/opencode/     .opencode/skills/share-web-app/ (instructions and license)
// Nothing is published or installed. Output depends only on the source files.
import { join } from 'node:path';
import { REPOSITORY, build, toPosix } from './lib.mjs';

const outDir = process.argv[2] ? process.argv[2] : join(REPOSITORY, 'dist');
try {
    const digests = build(outDir);
    for (const [client, digest] of Object.entries(digests)) {
        console.log(`${client.padEnd(12)} ${toPosix(join(outDir, client))}  sha256 ${digest}`);
    }
} catch (error) {
    console.error(error.message);
    process.exit(1);
}
