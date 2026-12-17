#!/usr/bin/env node
// Refresh the two repository marketplace entries and the portable plugin card.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { REPOSITORY, repositoryEntries } from './lib.mjs';

for (const [relative, text] of Object.entries(repositoryEntries())) {
    const file = join(REPOSITORY, relative);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    console.log(relative);
}
