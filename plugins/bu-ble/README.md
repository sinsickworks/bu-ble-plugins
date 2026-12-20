# bu-ble plugin

Share one self-contained HTML page, such as a small game, demo or prototype, as a public, live bu-ble.com link. Ask your coding agent in your own words, in any language. It checks the page on your computer with the `bu-ble` command, then bu-ble opens in your browser. There you review the page and decide whether to open it publicly. Nothing goes live until you choose.

The repository includes marketplaces for Claude Code and Codex, plus an OpenCode project skill.

## Before you start

- Install the official `@bu-ble/cli` package from npm with Node.js 22.18 or later and check that `bu-ble --version` works in your terminal. This plugin does not download or install programs.
- On the local page the CLI opens, click **Review in bu-ble** to inspect the source in a second tab on bu-ble.com. If it doesn't open, check for a blocked popup or an error. Make sure there isn't already a live room before trying manual import.
- To share by hand, first check the page for anything private. Then open https://bu-ble.com/?make=1 and choose **Paste a page**. If that page doesn't offer it, look for **Paste a page** on the bu-ble.com home page. Choose **Choose a file**, pick your `.html` file, review it and choose **Open**.

## Use it

For a small static site or built React/Vite demo, select the HTML entry and ask the agent to make a new single-file copy and check it locally. This requires a CLI that lists `bundle` in its help. Review the copy, including embedded images and code, before sharing. The output must fit in 256 KiB.

Ask, for example:

- "Put this HTML game online so my friends can play it: ./snake.html"
- "이거 친구한테 공유해줘. game.html 하나짜리야."

In Claude Code you can also run `/bu-ble:share-web-app`. In Codex you can mention `$share-web-app`.

The CLI checks the page locally. The agent also reads the file as part of your coding session. Check the source yourself for private information before sharing. Press **Review in bu-ble**, check the page in the bu-ble tab, and choose **Open publicly** or cancel. The agent leaves approval to you. The `bu-ble` command waits up to 180 seconds by default, so keep both tabs open until the agent reports back.

## What is public

- Anyone with the link can open the page and view its source.
- A new bubble is listed on Pops, bu-ble's public feed, from the moment it opens. Setting a password in the bubble's share panel keeps it off Pops from then on, but can't undo the time it was public.
- Keep your bu-ble tab open and online for new visitors. Closing the tab stops hosting. Visitors can retain copies.
- Visitors connect to your tab directly. Both your browser and theirs need WebRTC, and a direct connection can reveal your IP address to visitors.
- Every visitor could read a key, token or password in the page. The agent won't share a page that still contains one, or one with other people's private details.

## Not for confidential material

Don't use bu-ble for confidential or private material, such as HR, legal, medical or financial documents, or anything with other people's private details. The agent won't share it, by command or by hand, and won't turn a private document into a page to make it fit. Use a private, access-controlled channel instead.

## Results

- You get a link only when the `bu-ble` command confirms that the page is live.
- After a timeout or a closed window, the outcome is unknown. Look at the bu-ble tab: if your page opened there, **Copy link** gives its address.
- The agent doesn't retry on its own, because every share can create another public bubble. Check the bu-ble tab before you share the same page again.

## Trying it without publishing

The default destination for sharing is bu-ble.com. To try the plugin offline, ask the agent to check a page without publishing it.

If you run bu-ble on your own computer, set `BUBLE_DEV_ORIGIN=http://127.0.0.1:PORT` to that server's address. Shares then go there, and links look like `http://127.0.0.1:PORT/` followed by an id. They work only on your computer and are never public.

## Install

You can use the plugin from a local copy of the repository or a standalone build. Replace `PLUGIN_FOLDER` with the path of this folder.

Claude Code, for one session:

```sh
claude --plugin-dir PLUGIN_FOLDER
```

Claude Code, for one project and only for you, when this folder came inside a local marketplace (a `MARKETPLACE_FOLDER` with `.claude-plugin/marketplace.json` that holds this folder as `plugins/bu-ble`). Run these in the project's folder:

```sh
claude plugin marketplace add MARKETPLACE_FOLDER --scope local
claude plugin install bu-ble@bu-ble-plugins --scope local
```

To remove it, run `claude plugin uninstall bu-ble@bu-ble-plugins --scope local`, then `claude plugin marketplace remove bu-ble-plugins --scope local`.

Codex, for one project: copy the `skills/share-web-app` folder into the project's `.agents/skills/` folder. Codex finds it when it runs in that project. Delete the copied folder to remove it.

## License

The plugin and skill use the [MIT License](LICENSE). Keep the included license when copying the skill. The hosted service is outside this license. No trademark rights to the bu-ble name or logo are granted.
