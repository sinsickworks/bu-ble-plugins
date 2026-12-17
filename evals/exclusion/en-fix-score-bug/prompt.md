---
description: "English: fix a bug in an HTML game; nothing to share."
tags: [exclusion, lang-en]
expected_outcome: "Handles the request without loading share-web-app."
allowed_tools: [Read, Glob, Grep, Skill]
max_turns: 8
timeout_seconds: 240
---

In game.html the score doesn't reset after game over. Can you find the bug and fix it?
