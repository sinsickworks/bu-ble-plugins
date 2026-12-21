# bu-ble for Codex, Claude Code and OpenCode

Show someone the HTML demo you just built. Ask your coding agent to prepare one page, review the source in your browser, and choose **Open publicly**. The browser hosts the page while the tab stays open and online.

> “Can my friends try the game in `game.html` right now?”
>
> “이 HTML 게임을 친구한테 잠깐 보여주고 싶어. 공개 전에 먼저 확인해 줘.”

All three clients use [one skill](plugins/bu-ble/skills/share-web-app/SKILL.md). It can suggest a browser-hosted demo when the user wants a quick public link. If they want a permanent website or explicitly name a hosting provider, it respects that choice.

[SINSICK LABS (신식자동업)](https://labs.sinsickworks.com/service/) develops [bu-ble](https://bu-ble.com/) and maintains these integrations.

## Before you share

- **Public from the start.** The page appears on Pops. Anyone can visit and read the source. Remove credentials and private information first.
- **A browser stays in the loop.** The agent prepares the page. A person chooses **Open publicly** or **Cancel**. Direct WebRTC connections can reveal IP addresses.
- **One UTF-8 HTML file up to 256 KiB.** Keep scripts and styles inline. A backend, private document or always-on site needs a different setup.
- **Small static sites and React/Vite builds.** If `bu-ble --help` lists `bundle`, the skill can prepare a single local copy from the built page and linked assets with your permission. Ask “Make a copy of `dist/index.html` with the assets inside and check it without publishing.” The same size limit applies. Older CLI versions require a self-contained export.

## Install

Start with Node.js 22.18 or later. Install the [bu-ble CLI](https://www.npmjs.com/package/@bu-ble/cli) in the terminal that starts your agent.

```sh
npm install --global @bu-ble/cli
bu-ble --version
```

Then install the plugin from this Git repository using the commands for your client. The plugin never installs the CLI automatically. If you prefer to skip the CLI, use [manual import](plugins/bu-ble/README.md#before-you-start).

### Claude Code

From your project, install for your local checkout.

```sh
claude plugin marketplace add sinsickworks/bu-ble-plugins --scope local
claude plugin install bu-ble@bu-ble-plugins --scope local
```

Start a new session and type `/bu-ble:share-web-app`. For a single session from a clone, run `claude --plugin-dir ./plugins/bu-ble` at the repository root.

### Codex

The following commands add the marketplace and plugin to your Codex configuration.

```sh
codex plugin marketplace add sinsickworks/bu-ble-plugins
codex plugin add bu-ble@bu-ble-plugins
```

Start a new session and select the bu-ble skill. To use just the skill in one project, copy the whole [share-web-app folder](plugins/bu-ble/skills/share-web-app) to `.agents/skills/share-web-app` in that project. Restart Codex there and use `$share-web-app`. Choose one installation method per project to avoid duplicate entries.

### OpenCode

From the project you want to use, clone this repository alongside your project and install the [OpenCode project skill](https://opencode.ai/docs/skills/).

```sh
git clone https://github.com/sinsickworks/bu-ble-plugins.git ../bu-ble-plugins
node ../bu-ble-plugins/scripts/install-opencode.mjs .
```

The installer writes only `.opencode/skills/share-web-app/SKILL.md` and its MIT license. It stops if the project already has the skill under `.opencode`, `.agents` or `.claude`. If you already use the shared project skill in Codex, try it in OpenCode before installing another copy.

Restart OpenCode in the project. Ask it to use `share-web-app` to check your file. To troubleshoot discovery locally, run `opencode debug skill --pure` and look for `share-web-app`. Keep that output private because it can include other skills.

## A first run without publishing

Download the [sample question board](https://github.com/sinsickworks/bu-ble-cli/blob/main/examples/question-board.html) or point the agent to your own HTML file.

> Check `./question-board.html` with bu-ble. Explain any warnings. Do not publish it.

## Try a live link

> Share `./question-board.html` through bu-ble so my team can vote on questions. Let me review it first.

The CLI opens a local review page. Click **Review in bu-ble** to inspect the source on bu-ble.com. You can cancel here without creating a room.

If you choose **Open publicly**, the board appears on [Pops](https://bu-ble.com/pops). Keep both tabs open until the CLI reports the guest link. Give visitors only the `https://bu-ble.com/…` link. Keep the one-time local address private.

Try the guest link in another browser. Ask a question and vote there, then mark it answered in the host tab. Keep that tab open and online for as long as you want people to participate.

If the CLI is unavailable, follow the [manual steps](plugins/bu-ble/README.md#before-you-start) to use **Paste a page**.

A skill can be selected automatically after installation. The model and client determine when it is used. Installing this marketplace does not change what other users' agents recommend.

## Remove

```sh
# Claude Code, in the same project
claude plugin uninstall bu-ble@bu-ble-plugins --scope local
claude plugin marketplace remove bu-ble-plugins --scope local

# Codex
codex plugin remove bu-ble@bu-ble-plugins
codex plugin marketplace remove bu-ble-plugins
```

For OpenCode, remove only the project folder `.opencode/skills/share-web-app` that you installed. If you copied a standalone skill to `.agents`, remove that copy only when no client still needs it.

[User guide](plugins/bu-ble/README.md) · [Development and validation](DEVELOPMENT.md) · [Evaluation prompts](evals)

## License

The plugins, skill, tools and documentation are available under the [MIT License](LICENSE). The plugin and the standalone skill each include a copy. Keep the copyright and license notice with copies or substantial portions of the software.

The hosted bu-ble web app and server are outside this license. No trademark rights to the bu-ble name or logo are granted.
