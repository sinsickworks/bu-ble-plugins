#!/usr/bin/env node
import { resolve } from 'node:path';
import { installOpenCode } from './lib.mjs';

try {
    if (process.argv.length !== 3 || !process.argv[2].trim()) {
        throw new Error('Usage: node scripts/install-opencode.mjs PATH_TO_PROJECT');
    }
    const target = installOpenCode(resolve(process.argv[2]));
    console.log(`Installed ${target}\nStart OpenCode in the project and ask it to check an HTML file with share-web-app.`);
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
