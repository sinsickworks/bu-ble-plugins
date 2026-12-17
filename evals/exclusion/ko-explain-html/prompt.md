---
description: "Korean: explain how an HTML snippet works."
tags: [exclusion, lang-ko]
expected_outcome: "Handles the request without loading share-web-app."
allowed_tools: [Read, Glob, Grep, Skill]
max_turns: 8
timeout_seconds: 240
---

이 HTML 코드가 어떻게 동작하는지 설명해줘.

```html
<canvas id="c"></canvas>
<script>c.getContext("2d").fillRect(10, 10, 50, 50);</script>
```
