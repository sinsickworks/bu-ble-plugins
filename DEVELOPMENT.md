# Developing the bu-ble plugin

A Git checkout is a marketplace for both clients. The installable directory is [plugins/bu-ble](plugins/bu-ble). The two manifests and portable card point to a single [skill](plugins/bu-ble/skills/share-web-app). Scripts, tests, evaluation prompts and local build outputs stay outside the installable directory.

## Change a skill or card

1. Edit `plugins/bu-ble/skills/share-web-app/SKILL.md`, its `agents/openai.yaml`, or the user guide in `plugins/bu-ble/README.md`.
2. For metadata changes, update `plugins/bu-ble/.codex-plugin/plugin.json` and `plugins/bu-ble/.claude-plugin/plugin.json`. Keep the name, version, description, author, home page, repository, license and keywords consistent.
3. Run `npm run sync` to regenerate the files below. Commit those files with the source changes. Edit the license notice only in the repository's root `LICENSE`.
4. Use `npm run build` to refresh any standalone copies in `dist/`. Run the checks before publishing a change.

| Generated file | Purpose |
| --- | --- |
| `.agents/plugins/marketplace.json` | Codex marketplace |
| `.claude-plugin/marketplace.json` | Claude Code marketplace |
| `plugins/bu-ble/plugin.json` | [Portable plugin manifest](https://developers.openai.com/plugins/build/plugins) with OpenAI card and onboarding settings |
| `plugins/bu-ble/LICENSE` | MIT notice for installed plugins |
| `plugins/bu-ble/skills/share-web-app/LICENSE` | MIT notice for the standalone skill |

The icon is a 512 × 512 PNG inside the skill. Check its provenance and update the pinned hash in `scripts/check.mjs` if it changes. Every installed file belongs to the explicit file list in `scripts/lib.mjs`. Keep the allowed command flags aligned with the [CLI protocol](https://github.com/sinsickworks/bu-ble-cli/blob/main/docs/cli-share-v1.md).

## Check a checkout

Use Node.js 22.18 or later. There are no project dependencies to install.

```sh
npm run check
npm test
```

The static checks cover the single skill, privacy guidance, supported CLI commands, both marketplace entries, installed files, icons, evaluation prompts and reproducible builds. The tests include altered fixtures that must fail validation.

For isolated client tests, install the Codex CLI and Claude Code. The skill validator uses Python with PyYAML and the `skill-creator` validator distributed with Codex. Omit `--require` to skip tools you don't have.

```sh
node scripts/platform-check.mjs --repository --require
node scripts/platform-check.mjs --require
```

The first command installs the Git layout from a temporary copy. The second tests each client's standalone package. Both use temporary client homes. They check that Claude Code loads the skill and Codex recognizes the card, icon, setup skill and available skill names. The tests do not publish anything or call a model.

## Build a standalone marketplace

```sh
npm run build
```

This replaces the generated `dist/` directory. `dist/codex/` and `dist/claude-code/` are independent local marketplaces. Direct installation from Git requires no build. Each standalone copy contains just its client's manifest files and the shared payload.

## Check OpenCode

`npm run build` also writes `dist/opencode/.opencode/skills/share-web-app/`. It contains the same instructions and MIT license used by the marketplace plugins. The project installer and the archive share the same writer.

With OpenCode installed, add `--opencode` to either platform check. The Git check exercises the installer and the build check uses the packaged files. Both verify the exact path via `opencode debug skill --pure` in a temporary project. No prompt is sent to a model.

## GitHub releases

The [workflow](.github/workflows/verify-release.yml) builds and tests pull requests, pushes to `main` and version tags on Linux and Windows. Linux also unpacks and compares the three archives, including the hidden client directories. On a push, the run keeps the archives and `SHA256SUMS` for seven days.

Update the version in both plugin manifests and run `npm run sync` before merging a release. Push a new `vMAJOR.MINOR.PATCH` tag on a tested commit on `main` to publish a GitHub release. The tag must match the manifests. The release job checks the tag and checksums again before attaching the archives. Marketplace directory submission is separate.

## Measure skill selection

The [evaluation prompts](evals) include eight intended activations and ten exclusions in English and Korean. They cover temporary links, static and Vite builds, private documents, platform preferences, permanent hosting and tasks unrelated to sharing. The [Claude Code plugin eval](https://code.claude.com/docs/en/plugin-evals) loader checks these files under a zero-cost ceiling in the platform tests. No model response is scored by those checks.

For an actual evaluation, make a disposable copy of `plugins/bu-ble` and copy `evals/` inside it. Run `claude plugin eval PATH_TO_COPY` after reviewing the prompts. This uses your Claude Code account and counts toward usage. Keep the read-only tool restrictions in the prompts. Keep results out of version control.

Try the same prompts in separate Codex sessions with and without this plugin installed. Record whether the skill was selected and whether the response respected the user's choice and privacy. A successful install does not predict a selection rate.
