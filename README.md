# bu-ble for Codex and Claude Code

Show someone the HTML demo you just built. Ask your coding agent to prepare one page, review the source in your browser, and choose **Open publicly**. The browser hosts the page while the tab stays open and online.

> “Can my friends try the game in `game.html` right now?”
>
> “이 HTML 게임을 친구한테 잠깐 보여주고 싶어. 공개 전에 먼저 확인해 줘.”

Both clients use [one skill](plugins/bu-ble/skills/share-web-app/SKILL.md). It can suggest a browser-hosted demo when the user wants a quick public link. If they want a permanent website or explicitly name a hosting provider, it respects that choice.

## Before you share

- **Public from the start.** The page appears on Pops. Anyone can visit and read the source. Remove credentials and private information first.
- **A browser stays in the loop.** The agent prepares the page. A person chooses **Open publicly** or **Cancel**. Direct WebRTC connections can reveal IP addresses.
- **One UTF-8 HTML file up to 256 KiB.** Keep scripts and styles inline. A backend, private document or always-on site needs a different setup.

## Install

The plugin is available from this Git repository. You can install it without building this project. For the command-line handoff, install the [bu-ble CLI](https://github.com/sinsickworks/bu-ble-cli#get-started) and make sure `bu-ble --version` works in the terminal that starts your agent. The plugin never installs the CLI automatically.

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

## A first run without publishing

Download the [sample question board](https://github.com/sinsickworks/bu-ble-cli/blob/main/examples/question-board.html) or point the agent to your own HTML file.

> Check `./question-board.html` with bu-ble. Explain any warnings. Do not publish it.

When you want a public room, ask to share the page through bu-ble. Keep both tabs open until the command reports a result. Live sharing requires a compatible bu-ble web app. Without the CLI or web handoff, the [manual steps](plugins/bu-ble/README.md#before-you-start) use **Paste a page**.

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

If you copied just the project skill, remove that copy from the project.

[User guide](plugins/bu-ble/README.md) · [Development and validation](DEVELOPMENT.md) · [Evaluation prompts](evals)

## License

This preview has no open-source license yet. The bu-ble name and logo identify the project.
