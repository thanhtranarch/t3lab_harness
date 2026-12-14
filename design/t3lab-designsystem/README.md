# T3Lab design system (pinned copy)

The harness's tokens, component CSS and assistant icons come from the T3Lab design system repo,
[thanhtranarch/t3lab-designsystem](https://github.com/thanhtranarch/t3lab-designsystem). This folder holds
the files the harness loads, copied unchanged at the commit in `../design-system.lock.json`.

| File here | In the design-system repo |
|---|---|
| `tokens.css` | `dist/tokens.css` (from `foundations/tokens.json`) |
| `harness.css` | `products/harness/harness.css` (the harness component layer) |
| `assistant-icons.svg` | `products/harness/assistant-icons.svg` |

Do not edit these files. Change the design-system repo, then:

```
node scripts/sync-design-system.mjs <commit-or-tag>
```

`pnpm test:scripts` fails when a copy no longer matches the lock.

The app always sets `data-theme` on `<html>` (`night`, `light` or `dark`); without it the tokens follow the OS.
