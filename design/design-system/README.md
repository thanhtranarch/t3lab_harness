# T3 Lattice: the T3Lab Harness design system

**Style:** dark information design. The look comes from data-viz infographics: a near-black canvas, thin grey lattices, and saturated colours only where they carry data. Typical examples are isometric stacks, metro-map lines, dot-matrix heatmaps and radial networks.

## Files
| File | What it holds |
|---|---|
| `tokens.css` | Every colour, type, space, radius, line and motion token, for both themes. Night is the default; Paper is the light theme. |
| `components.css` | Base parts: tile, card, float, button, segmented control, tabs, input, chip, tag, status, switch, table, meter, key. |
| `../ui-prototype/index.html` | The app built only from these tokens and parts. |

## Five rules
1. **Chrome is grey, colour is data.** UI frames use only surfaces, lines and text tokens. The `--t3-data-*` colours appear only when they mean something: an agent, a building system, a state or a heat value.
2. **One meaning, one colour, everywhere.** Coordinator is always cyan, Revit agent green, Spec reader yellow and Local checker violet. Supply air is blue, return magenta, exhaust orange, structure indigo, and a clash is always red. A colour never changes meaning between screens.
3. **Tiles on a canvas.** Each work area is a `t3-tile` with a 14 px radius, set on `--t3-canvas` with a 6 px gap. Nothing else gets borders or shadows. Only floating tools (`t3-float`) and dialogs cast a shadow.
4. **Labels speak in condensed capitals, briefly.** `t3-label` uses Barlow Condensed in uppercase with 0.04 em tracking. Use it only for short section names, table heads and chart axes, never as an eyebrow above a heading. Titles use the same face at a larger size. Body text is Inter, and numbers and IDs are JetBrains Mono.
5. **Show structure as lines.** Prefer lines, nodes and grids (metro maps, radial graphs, isometric planes, dot matrices) over boxes and cards. Line weights are 1 px hairline, 1.5 px data and 2.5 px emphasis.

## Colour
| Role | Night | Paper | Use |
|---|---|---|---|
| canvas | `#0A0A0A` | `#FAFAFA` | app background |
| surface-1 to 4 | `#141416` → `#2E2E33` | `#FFF` → `#E3E3E3` | tile, raised, hover, pressed |
| text / 2 / 3 | `#ECECEF` / `#A1A1AA` / `#6E6E78` | `#141418` / `#55555F` / `#8A8A94` | main, secondary, labels |
| data-1 cyan | `#3FD0E8` | `#0B9DB8` | coordinator, info, focus |
| data-2 magenta | `#E8509E` | `#C42B7E` | return air |
| data-3 yellow | `#EFD443` | `#B08F00` | spec reader, warning |
| data-4 green | `#5ACB6A` | `#2E9A41` | Revit agent, ok, proposal |
| data-5 orange | `#F08A33` | `#D2681A` | exhaust, 3D camera |
| data-6 violet | `#9D7CF4` | `#6E4FD6` | local model |
| data-7 blue | `#4E8EF7` | `#2563EB` | supply air, running |
| data-8 red | `#F0503F` | `#D93A2B` | errors and clashes only |
| heat 1 → 6 | `#3A2552` → `#F8DA5C` | light ramp | dot matrices, density |

The drawing sheet itself always stays on white paper with print colours, so it looks the same as the issued PDF.

## Type scale
| Token | Size | Face | Use |
|---|---|---|---|
| `--t3-fs-xl` | 28 | Barlow Condensed 600 | page title |
| `--t3-fs-lg` | 20 | Barlow Condensed 600 | section title |
| `--t3-fs-md` | 15 | Inter 600 | panel title |
| `--t3-fs-body` | 13 | Inter 400 | default |
| `--t3-fs-sm` | 12 | Inter / Mono | table cells, secondary |
| `--t3-fs-label` | 11 | Barlow Condensed 600, caps | labels, axes |
| `--t3-fs-2xl` | 44 | Barlow Condensed 600 | big numbers |

## Space, shape and motion
- **Space:** a 4 px base: 2, 4, 6, 8, 12, 16, 20, 24, 32, 48.
- **Radii shrink as elements nest:** tile 14, card 10, control 7, tag 4, pill 999.
- **Motion:** 120 ms for hover and 180 ms for state changes, with `cubic-bezier(.23,1,.32,1)`. Camera moves take 450 ms. Data never animates on load; the run diagram only replays when the user asks. The live pulse is the only loop. Reduced motion keeps colour and opacity fades.

## Signature patterns
| Pattern | Where | How |
|---|---|---|
| Metro map | Plugin detail: which agent uses which skill and tool | Coloured lines with rounded 90° turns and a canvas-coloured casing at crossings |
| Radial network | Knowledge graph | Nodes on a ring, grouped by type, with curved links and hover to trace |
| Isometric stack | Agent run | One plane per agent; time runs along the plane; messages are vertical lines with cube ends |
| Dot matrix | Tool pack rollout per PC per day | Small squares coloured by version, with red for load failures |
| Revision cloud | Approvals, markups | A scalloped red outline around whatever needs a decision |

## Do and don't
- **Do** use `--c` on `t3-chip`, `t3-tag` and `t3-status` to set their colour from a data token.
- **Do** put tools that float over the viewer in `t3-float`.
- **Don't** add gradients, glows or coloured backgrounds to chrome.
- **Don't** use red for anything except errors and clashes.
- **Don't** put a coloured border on a whole card. Tint the icon or the tag instead.

## Audit sources
The rules were checked against seven public design repos: Google DESIGN.md, awesome-design-md, Impeccable, Hallmark, Taste Skill, UI/UX Pro Max and Emil Kowalski's skills. `/DESIGN.md` at the repo root is the agent-readable version of this system in Google's format.

| Rule | Source | Applied |
|---|---|---|
| No side bar on the active rail item | Impeccable side-tab, Hallmark 3 | Filled tile only |
| No eyebrow above headings | Impeccable kicker, Hallmark 54 | Meta moved under titles |
| No KPI wall | Impeccable hero-metric, Hallmark data-viz | Quiet facts row |
| No decorative blur | Impeccable glassmorphism | Solid overlays |
| Chart labels in ink | Hallmark data-viz | Swatch beside the label |
| Table fallback for diagrams | UI/UX Pro Max charts | Event table under the run view |
| Data does not animate on mount | Emil Kowalski | Replay only on request |
| Caps tracking ≤ 0.05 em, 11 px floor | Impeccable, Hallmark 67/75 | 0.04 em, 11 px |
| Text ≥ 4.5:1 | WCAG via all repos | Subtle text `#8B8B95` |
| Strong ease-out, 0.97 press | Emil Kowalski | `cubic-bezier(.23,1,.32,1)` |
