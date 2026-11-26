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
4. **Labels speak in condensed capitals.** `t3-label` uses Barlow Condensed in uppercase with 0.08 em tracking. Use it for section names, table heads and chart axes. Titles use the same face at a larger size. Body text is Inter, and numbers and IDs are JetBrains Mono.
5. **Show structure as lines.** Prefer lines, nodes and grids (metro maps, radial graphs, isometric planes, dot matrices) over boxes and cards. Line weights are 1 px hairline, 1.5 px data and 2.5 px emphasis.

## Colour
| Role | Night | Paper | Use |
|---|---|---|---|
| canvas | `#0E0E10` | `#E9E9EC` | app background |
| surface-1 to 4 | `#17171A` → `#33333A` | `#FFF` → `#E1E1E7` | tile, raised, hover, pressed |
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
- **Motion:** 120 ms for hover and 180 ms for state changes, with `cubic-bezier(.2,.7,.2,1)`. A data reveal takes 600 ms, and only one runs per screen. The live pulse is the only looping animation. Every animation respects reduced motion.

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
