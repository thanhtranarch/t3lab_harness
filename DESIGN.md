---
version: alpha
name: T3 Lattice
description: "Design system for T3Lab Harness, a dark, dense desktop workbench where BIM engineers run AI agents on Revit models and PDF drawings. Near-black canvas, grey chrome, colour reserved for data, condensed caps labels, mono for numbers."
colors:
  primary: "#F4F4F5"
  on-primary: "#0A0A0A"
  primary-hover: "#DCDCE0"
  canvas: "#0A0A0A"
  surface: "#141416"
  surface-raised: "#1B1B1E"
  surface-hover: "#242428"
  surface-pressed: "#2E2E33"
  overlay: "#18181B"
  hairline: "#222226"
  hairline-strong: "#34343A"
  on-surface: "#ECECEF"
  on-surface-muted: "#A1A1AA"
  on-surface-subtle: "#8B8B95"
  focus: "#3FD0E8"
  error: "#F0503F"
  warning: "#EFD443"
  success: "#5ACB6A"
  info: "#3FD0E8"
  live: "#C9302C"
  data:
    cyan: "#3FD0E8"
    magenta: "#E8509E"
    yellow: "#EFD443"
    green: "#5ACB6A"
    orange: "#F08A33"
    violet: "#9D7CF4"
    blue: "#4E8EF7"
    red: "#F0503F"
    neutral: "#8B8B94"
  system:
    supply: "#4E8EF7"
    return: "#E8509E"
    exhaust: "#F08A33"
    structure: "#7B7EE6"
    architecture: "#D8D2C8"
  sheet:
    paper: "#FFFFFF"
    select: "#0B9DB8"
  paper:
    canvas: "#FAFAFA"
    surface: "#FFFFFF"
    surface-raised: "#F5F5F5"
    on-surface: "#0A0A0A"
    on-surface-muted: "#52525B"
    on-surface-subtle: "#5F5F69"
    primary: "#0A0A0A"
    on-primary: "#FFFFFF"
typography:
  display:
    fontFamily: Barlow Condensed
    fontSize: 28px
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: 0em
  title:
    fontFamily: Barlow Condensed
    fontSize: 20px
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: 0em
  heading:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: 0em
  body:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: 0em
  body-sm:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: 0em
  label-caps:
    fontFamily: Barlow Condensed
    fontSize: 11px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: 0.04em
  data:
    fontFamily: JetBrains Mono
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: 0em
    fontFeature: '"tnum", "zero"'
  number-lg:
    fontFamily: Barlow Condensed
    fontSize: 44px
    fontWeight: 600
    lineHeight: 1
    letterSpacing: -0.01em
rounded:
  xs: 4px
  sm: 7px
  md: 10px
  lg: 14px
  xl: 20px
  full: 9999px
spacing:
  "1": 2px
  "2": 4px
  "3": 6px
  "4": 8px
  "5": 12px
  "6": 16px
  "7": 20px
  "8": 24px
  "9": 32px
  "10": 48px
  tile-gap: 6px
  control-height: 30px
  control-height-sm: 24px
  row-height: 32px
  titlebar-height: 44px
  rail-width: 52px
  sidebar-width: 248px
  assistant-width: 392px
motion:
  hover:
    duration: 80ms
    delay: 0ms
    timingFunction: ease
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
  press:
    duration: 0ms
    delay: 0ms
    timingFunction: linear
  enter:
    duration: 160ms
    delay: 0ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
  exit:
    duration: 100ms
    delay: 0ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
  disclose:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
  panel:
    duration: 200ms
    delay: 0ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
  camera-move:
    duration: 250ms
    delay: 0ms
    timingFunction: cubic-bezier(0.77, 0, 0.175, 1)
  shimmer:
    duration: 1600ms
    delay: 0ms
    timingFunction: linear
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.full}"
    height: 30px
    padding: 0 12px
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.full}"
    height: 30px
    padding: 0 12px
  button-secondary-hover:
    backgroundColor: "{colors.surface-hover}"
    textColor: "{colors.on-surface}"
  icon-button-pressed:
    backgroundColor: "{colors.surface-pressed}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.full}"
    size: 30px
  input:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    height: 30px
    padding: 0 12px
  switch-on:
    backgroundColor: "{colors.data.cyan}"
    textColor: "{colors.surface}"
    rounded: "{rounded.full}"
    size: 30px
  chip:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.full}"
    height: 24px
    padding: 0 10px
  segmented-selected:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.full}"
    height: 26px
  approval-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.lg}"
    padding: 12px 16px
  tile:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.lg}"
  card:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.md}"
    padding: 12px
  float-toolbar:
    backgroundColor: "{colors.overlay}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.md}"
    padding: 4px
  section-label:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-subtle}"
    typography: "{typography.label-caps}"
  list-item:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    height: "{spacing.row-height}"
  list-item-meta:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-sm}"
  list-item-selected:
    backgroundColor: "{colors.surface-hover}"
    textColor: "{colors.on-surface}"
  table-header:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface-subtle}"
    typography: "{typography.label-caps}"
  table-cell-number:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.data}"
  tag-agent-coordinator:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.data.cyan}"
    typography: "{typography.label-caps}"
    rounded: "{rounded.xs}"
  tag-agent-revit:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.data.green}"
    typography: "{typography.label-caps}"
    rounded: "{rounded.xs}"
  tag-agent-spec:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.data.yellow}"
    typography: "{typography.label-caps}"
    rounded: "{rounded.xs}"
  tag-agent-local:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.data.violet}"
    typography: "{typography.label-caps}"
    rounded: "{rounded.xs}"
  tag-external:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.data.orange}"
    typography: "{typography.label-caps}"
    rounded: "{rounded.xs}"
  tag-running:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.data.blue}"
    typography: "{typography.label-caps}"
    rounded: "{rounded.xs}"
  tag-return-air:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.data.magenta}"
    typography: "{typography.label-caps}"
    rounded: "{rounded.xs}"
  tag-neutral:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.data.neutral}"
    typography: "{typography.label-caps}"
    rounded: "{rounded.xs}"
  status-error:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.error}"
    typography: "{typography.body-sm}"
  status-ok:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.success}"
    typography: "{typography.body-sm}"
  status-warning:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.warning}"
    typography: "{typography.body-sm}"
  live-badge:
    backgroundColor: "{colors.live}"
    textColor: "{colors.primary}"
    typography: "{typography.label-caps}"
    rounded: "{rounded.xs}"
  focus-ring:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.focus}"
  divider:
    backgroundColor: "{colors.hairline}"
    height: 1px
  control-border:
    backgroundColor: "{colors.hairline-strong}"
    width: 1px
  status-info:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.info}"
    typography: "{typography.body-sm}"
  canvas-text:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.body-sm}"
  stat-number:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.on-surface}"
    typography: "{typography.number-lg}"
  page-title:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.display}"
  section-title:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.title}"
  panel-title:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    typography: "{typography.heading}"
  system-swatch-supply:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.system.supply}"
  system-swatch-return:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.system.return}"
  system-swatch-exhaust:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.system.exhaust}"
  system-swatch-structure:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.system.structure}"
  system-swatch-architecture:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.system.architecture}"
  clash-marker:
    backgroundColor: "{colors.canvas}"
    textColor: "{colors.data.red}"
  paper-surface:
    backgroundColor: "{colors.paper.surface}"
    textColor: "{colors.paper.on-surface}"
    typography: "{typography.body}"
  paper-surface-muted:
    backgroundColor: "{colors.paper.surface-raised}"
    textColor: "{colors.paper.on-surface-muted}"
    typography: "{typography.body-sm}"
  paper-canvas-label:
    backgroundColor: "{colors.paper.canvas}"
    textColor: "{colors.paper.on-surface-subtle}"
    typography: "{typography.label-caps}"
  paper-button-primary:
    backgroundColor: "{colors.paper.primary}"
    textColor: "{colors.paper.on-primary}"
    typography: "{typography.body-sm}"
    rounded: "{rounded.sm}"
    height: 30px
---

# T3 Lattice

## Overview

T3 Lattice is the design system of **T3Lab Harness**, a Windows desktop app where BIM engineers chat with AI agents that read PDF drawings, query knowledge bases and edit live Revit models. The users are engineers and BIM coordinators who keep the app open all day beside Revit. They need dense information, exact numbers and calm chrome, not marketing polish.

The look comes from **dark information design**: data-viz infographics drawn on near-black paper. These are isometric stacks, metro-map lines, dot-matrix heatmaps and radial networks. The interface is a set of tiles floating on a dark canvas, with grey chrome and saturated colour used only where it carries meaning.

**Key Characteristics:**
- Chrome is grey; colour is data. No accent colour appears on frames, headers or decorative areas.
- One meaning, one colour, on every screen. Coordinator is cyan, a clash is red, and supply air is blue, everywhere.
- Work areas are tiles (`{rounded.lg}`) on `{colors.canvas}` with a 6 px gap. Tiles have no border and no shadow.
- Short section names, table heads and chart axes use `{typography.label-caps}`: condensed capitals tracked to 0.04 em, never as an eyebrow above a heading and never on buttons or data cells.
- Numbers, IDs, sizes and code use `{typography.data}` with tabular figures.
- Structure is drawn as lines, nodes and grids, not as boxes inside boxes.
- The drawing sheet always stays white paper with print colours, so it matches the issued PDF.
- Night is the default theme. Paper is the light theme for bright offices and print.
- The app's light theme (`data-theme="light"`) is monochrome: an off-white canvas `#FAFAFA`, white tiles, neutral greys, black primary buttons shaped as pills. The start screen centres the T3 mark on a soft glow over a large, tightly tracked headline; in light it has no colour wash.
- The dark theme is near-black (`#0A0A0A` canvas, neutral tiles) with white pill primary buttons. Its start screen has a soft, blurred blue light from above behind a bold (700) Barlow Condensed headline, a short greeting picked once per new chat; the composer sits on it as a solid block. The product site (`apps/site`) uses the same look.

## Colors

### Primary
- **Bone** ({colors.primary}), `#F4F4F5`. The primary action: one light button per view, such as "Approve sheet" or "Allow". On Night it is the brightest surface, so it needs no hue.
- **Bone hover** ({colors.primary-hover}), `#DCDCE0`.

### Surfaces (Night)
- **Canvas** ({colors.canvas}), `#0A0A0A`: app background and the gaps between tiles.
- **Surface** ({colors.surface}), `#141416`: tiles (sidebar, main view, assistant).
- **Raised** ({colors.surface-raised}), `#1B1B1E`: inputs, cards and rows inside a tile.
- **Hover** ({colors.surface-hover}), `#242428`; **Pressed** ({colors.surface-pressed}), `#2E2E33`.
- **Overlay** ({colors.overlay}), `#18181B`: floating toolbars, menus, the palette and dialogs. Solid, never blurred.
- **Hairline** ({colors.hairline}) and **Hairline strong** ({colors.hairline-strong}): dividers and control borders only.

### Text
- **On surface** ({colors.on-surface}), `#ECECEF`: main text.
- **Muted** ({colors.on-surface-muted}), `#A1A1AA`: secondary text and descriptions.
- **Subtle** ({colors.on-surface-subtle}), `#8B8B95`: labels, captions and meta. It is about 5:1 on `{colors.surface}`. Never go darker for text.

### Data palette (categorical, in this order)
| Token | Night | Role |
|---|---|---|
| `{colors.data.cyan}` | `#3FD0E8` | Coordinator agent, info, focus ring |
| `{colors.data.green}` | `#5ACB6A` | Revit agent, success, proposed change |
| `{colors.data.yellow}` | `#EFD443` | Spec reader agent, warning |
| `{colors.data.violet}` | `#9D7CF4` | Local model agent |
| `{colors.data.orange}` | `#F08A33` | External CLI agents, 3D camera, exhaust air |
| `{colors.data.blue}` | `#4E8EF7` | Running state, supply air |
| `{colors.data.magenta}` | `#E8509E` | Return air |
| `{colors.data.red}` | `#F0503F` | Errors and clashes only |
| `{colors.data.neutral}` | `#8B8B94` | Other, unknown, idle |

### Building systems
Supply `{colors.system.supply}` blue, return `{colors.system.return}` magenta, exhaust `{colors.system.exhaust}` orange, structure `{colors.system.structure}` indigo, architecture `{colors.system.architecture}` warm grey at 30% opacity. These follow common MEP drawing habits.

### Heat ramp
Use the heat ramp for dot matrices and density only: `#3A2552 → #6E2C7E → #B23A82 → #E85A6A → #F69A47 → #F8DA5C`. Empty cells are white at 7%. It is defined in `design/t3lab-designsystem/tokens.css` as `--t3-heat-1..6`.

### Paper theme
`{colors.paper.canvas}`, `{colors.paper.surface}` and `{colors.paper.on-surface}` replace the Night surfaces. The primary action becomes `{colors.paper.primary}`, a near-black button. The data colours shift darker to keep 3:1 against white; see `tokens.css`.

## Typography

| Token | Font | Size | Weight | Line height | Tracking | Use |
|---|---|---|---|---|---|---|
| `{typography.display}` | Barlow Condensed | 28 px | 600 | 1.15 | 0 | Page title |
| `{typography.title}` | Barlow Condensed | 20 px | 600 | 1.15 | 0 | Section title, element name in a card |
| `{typography.heading}` | Inter | 15 px | 600 | 1.3 | 0 | Panel title, card title |
| `{typography.body}` | Inter | 13 px | 400 | 1.45 | 0 | Default UI text |
| `{typography.body-sm}` | Inter | 12 px | 400 | 1.45 | 0 | Secondary text, buttons, chips |
| `{typography.label-caps}` | Barlow Condensed | 11 px | 600, UPPERCASE | 1.2 | 0.04 em | Short labels, table heads, axes, tags |
| `{typography.data}` | JetBrains Mono | 12 px | 400 | 1.4 | 0 | Numbers, IDs, sizes, code, timestamps |
| `{typography.number-lg}` | Barlow Condensed | 44 px | 600 | 1 | −0.01 em | Big stats, scores |

### Principles
- Use three families, each with one job: condensed for structure, Inter for reading, mono for values. Don't mix them inside one label.
- Use caps only in `label-caps`. Titles and buttons use sentence case.
- Numbers in tables and stats use tabular figures and are right-aligned.
- Keep reading text under 75 characters per line. 11 px is the smallest size anywhere, including chart ticks.
- No eyebrow or kicker label above a heading. Put meta (kind, scope, version) on a muted line under the title.

### Note on font substitutes
On Windows without web fonts: Barlow Condensed → Bahnschrift SemiCondensed, Inter → Segoe UI Variable, JetBrains Mono → Cascadia Mono.

## Layout

### App shell
The shell runs in this order: a 44 px title bar, a 52 px rail, a 248 px sidebar tile, the main tile, a 392 px assistant tile, and a 24 px status line. The tiles sit on `{colors.canvas}` with a `{spacing.tile-gap}` gap. The sidebar and the assistant can each be hidden. Below 1180 px the assistant becomes an overlay; below 860 px the sidebar hides.

### View shell
Every rail view except Chat is built from one shell (`apps/desktop/src/views/ViewShell.tsx`, CSS `.vs…` in `app.css`), so switching views moves nothing:
- **Main tile:** 24 px padding, then a header of fixed height (56 px): the title in `{typography.display}` on a 32 px row with the actions (the page's buttons: New skill, Mark all as seen) at its right, and one muted sub-line of 20 px (meta, or the first sentence of the explanation with "Learn more"). Title and sub-line never wrap; the header keeps its height when the sub-line or the actions are missing.
- **Controls first, text behind ⓘ:** a page shows its buttons, switches and fields. How something works goes in `<Info>`: a 24 px ⓘ button inside the heading, label or row it explains, with the text in a floating panel. Always in view: states, errors, warnings, what leaves this PC, and what cannot be undone, in one short line. A step the app can do is a button, not an instruction.
- **Tab row:** tabs or a filter that switch what the page shows (the Inbox filter, Models, Builder, Improve, the Open/Closed filter of Needs you) sit in one row of 32 px directly under the header, at the left of the column, always visible; never in the header's actions.
- **Content:** starts 16 px under the header (or under the tab row), in one column of at most 1200 px. The main tile is the only scroll container and always keeps its scrollbar gutter (`scrollbar-gutter: stable`). A viewer (Drawings, a 3D model) fills the tile under the header, edge to edge.
- **Two variants:** a single column, or a side list (248 px tile: a 44 px head with a `label-caps` name, then the list) beside the same main tile. In both, the header and the column start 24 px inside the main tile; a single column is not moved to line up with a side-list view, so no empty band is left where no list exists.
- **Two-column bodies** use the shell's split (`ViewSplit`) inside the column: a 260 px list and its detail (Skills), two equal parts (Memory and its Context settings), or 3 : 2 (Improve). It falls to one column when the window is under 1000 px (800 px for the list split; 254 px more beside a side list). Nothing in a view has a fixed width wider than the column.
- **Below 860 px** the side list hides; a button in the header's actions lays it over the main tile.
- A view sets no padding, column width, title size or header of its own. A loading view shows the same shell with bars in place of the title and rows.

### Spacing
A 4 px base, with tokens `{spacing.1}` to `{spacing.10}` (2 to 48 px).
- **Controls:** 30 px high (`{spacing.control-height}`), 24 px when small. List rows are 32 px.
- **Inner padding:** 12 to 16 px in tiles, 12 px in cards.
- **Group spacing:** 8 px between related items, 16 to 24 px between groups.

### Viewer
The drawing viewer fills the main tile edge to edge. Every tool floats on top of it in `float-toolbar` panels placed at the corners, so the drawing is never covered in the middle:
- **Top left:** the sheet and mode controls.
- **Left edge:** the drawing tools.
- **Bottom centre:** the review bar.
- **Bottom right:** the camera controls.
- **Top right:** the properties card.

## Elevation & Depth

| Level | Treatment | Use |
|---|---|---|
| 0 | `{colors.canvas}` | App background, gaps |
| 1 | `{colors.surface}`, no border, no shadow | Tiles |
| 2 | `{colors.surface-raised}` | Cards, inputs, rows inside a tile |
| 3 | solid `{colors.overlay}`, 1 px hairline, shadow `0 18px 48px rgba(0,0,0,.55)` | Floating toolbars, menus, palette, dialogs, toasts |
| Focus | 2 px `{colors.focus}` outline, 2 px offset, appears instantly | Keyboard focus on any control |

Depth comes from lighter surfaces, not from shadows. Only level 3 casts a shadow.

## Shapes

Radii shrink as elements nest, so inner corners always look tighter than outer ones:
- `{rounded.xl}` 20 px: the chat composer and dialogs
- `{rounded.lg}` 14 px: tiles
- `{rounded.md}` 10 px: cards, floating panels
- `{rounded.sm}` 7 px: inputs, list rows
- `{rounded.xs}` 4 px: tags, keys
- `{rounded.full}`: buttons, icon buttons, segmented controls, chips, switches, status dots

Charts and drawings use sharp corners, except metro lines, which turn with a 9 px radius.

## Motion & Micro-interaction

Decide first whether something should move at all. Anything triggered from the keyboard, or seen dozens of times a day (rail switches, tabs, list rows, the command palette), does not animate.
Keep motion light (the owner's call, 2026-12-11, replacing "no movement" of 2026-12-01): short fades and a very small scale, CSS only, nothing that runs while nothing changes. No slide, no bounce, no animation library in the app (GSAP, Lenis and React Bits are for the product site only).
- **Hover** (`{motion.hover}`, 80 ms): background colour only.
- **State change** (`{motion.state-change}`, 120 ms, strong ease-out `cubic-bezier(0.23, 1, 0.32, 1)`): switches, selection.
- **Press** (`{motion.press}`, instant): the pressed background, no scale.
- **Open** (`{motion.enter}`, 160 ms, strong ease-out): menus, popovers, tooltips and dialogs fade in and scale from 0.97 to 1, from the side of the control that opened them. A dialog's backdrop fades in with it.
- **Close** (`{motion.exit}`, 100 ms): fade only, faster than opening.
- **Disclose** (`{motion.disclose}`, 180 ms): a tool card or a run step opens by height (grid rows `0fr` to `1fr`) while its content fades in.
- **Panel** (`{motion.panel}`, 200 ms): the artifact panel fades in; nothing moves.
- **Streamed text:** tokens are drawn in batches of about 40 ms; each new batch fades in over 120 ms. The caret stays still and fades out when the answer is done. The chat scrolls with the stream until the user scrolls up, and again once they are back at the bottom.
- **Segmented control** (the owner's call, 2026-12-02): one highlight slides to the pressed option in 160 ms with the strong ease-out. Labels never change weight or size, nothing else moves, there is no slide on mount, and reduced motion turns the slide off. Use the `Segmented` component for every 2–4 mode toggle.
- **Camera move** (`{motion.camera-move}`, 250 ms ease-in-out): the 3D view flying to a selection or changing mode. It is spatial, so it helps the user keep their place. The 3D view draws only when something changes (orbit, zoom, selection, a resize), never in an idle loop.
- **Lists that filter while typing** change in place: no loading rows, no sections that appear and vanish between keys; earlier results stay until new ones arrive.
- **Data never re-animates on mount or refresh.** The run diagram draws its messages one by one only when the user presses Replay.
- **No loops**, the LIVE badge included: it is a steady red dot. One exception (the owner's call, 2026-12-11): the label of the step that is running has a shimmer (`{motion.shimmer}`, `--t3-shimmer`, 1.6 s a pass), a soft band of the running blue moving across the text while the agent runs. It stops as soon as the step or the run ends, the status dot beside it stays still, and reduced motion turns it off (plain static text).
- **Never:** `ease-in` on UI, bounce, slide, layout animation, counters, decorative loops, page-load sequences.
- **Reduced motion:** scale, movement and loops stop; colour and opacity fades stay, so state changes are still visible.

## Voice & Content Strategy

- **Tone of voice:** plain, exact and calm, like a good site engineer. Short sentences in B1–B2 English. No exclamation marks, no "Oops", no marketing words.
- **Capitalization:** sentence case for titles, buttons and menus. Uppercase only through `label-caps`.
- **Terminology:** use the engineer's words: sheet, view, element, duct, beam, clash, revision, markup. Say "agent", "skill", "tool" and "plugin" exactly as defined in `docs/plugins-and-addins.md`.
- **Buttons:** a verb plus an object that says what happens: "Approve sheet", "Preview on sheet", "Send to learn". The result message repeats the verb: "Approved."
- **Model edits:** always say which instance, how many elements and how to undo. For example: "Edits 6 elements in Revit 2. You can undo it in Revit."
- **Empty states:** say what is missing and the next step. For example: "No routines yet. Ask an agent to set one up."
- **Errors:** say what happened and how to fix it. For example: "AutoCAD 2025 is not running. Open it, then check again."
- **Numbers and units:** millimetres for sizes (`600 × 400`, `180 mm`), metres with one or two decimals for heights (`2.62 m`), levels as `+2830`, times as `09:41`, and grids as `C / 4–5`. Put a space before a unit.

## Components

The CSS for every component is in `@design/t3lab-designsystem/harness.css`, and the app uses them in `@design/ui-prototype/index.html`.

### Buttons
Every button is a pill (`{rounded.full}`), as in the T3Lab design system (`t3lab-designsystem`, the source of truth for every T3Lab UI).
- **`button-primary`**: one per view, for the main action. Background `{colors.primary}`, text `{colors.on-primary}`, 30 px high.
- **`button-secondary`** (the default `.t3-btn`): a transparent fill with a 1 px `{colors.hairline-strong}` border and `{colors.on-surface}` text, weight 500.
- **Ghost button:** no border, for dense bars.
- **Danger button:** `{colors.error}` text with a 45% error border. Use it only for destructive actions.
- **`icon-button-pressed`**: 30 × 30 px, transparent until hover, for toggles. Pressed shows `{colors.surface-pressed}`.

### Inputs
- **`input`**: `{colors.surface-raised}` with no visible border; a 1 px `{colors.focus}` border shows on focus. The placeholder is `{colors.on-surface-subtle}`.
- **Switch:** a 30 × 18 px pill, `{colors.surface-pressed}` off and `{colors.data.cyan}` on, with a `{colors.surface}` knob and a small shadow.
- Labels sit above the field in `label-caps`.
- **Composer:** the chat's home, so it has the largest radius in the chat column: `{rounded.xl}` on `{colors.surface-raised}`, a solid block with no border (the border shows only on focus, in the focus colour). Send is a round 30 × 30 px primary button (`{rounded.full}`). The user's own message sits in a `{rounded.lg}` block on `{colors.surface-raised}`; the agent's answer has no block.

### Navigation
- **Rail:** icon buttons 40 px wide. The active one gets a lighter filled tile, with no side bar.
- **Tabs:** an underline in `{colors.on-surface}` with a mono count.
- **Segmented control:** for 2 to 4 modes, for example Sheet / Overlay / Model. A `{colors.surface-raised}` pill with no border; the pressed option is a `{colors.surface}` pill with a 1 px shadow.
- **Command palette:** opens with Ctrl K.

### Lists and tables
- **`list-item`**: 32 px high, with an icon tile, a title, a meta line and a right-aligned mono value.
- **`table-header`**: label-caps on a 1 px strong rule.
- **`table-cell-number`**: mono, right-aligned.

### Lanes (several agents in one chat)
- A message to several agents is **one block** in the chat column, never a grid of live chats: a header row (mode, count, time, tokens, **Stop all**) and one **lane** per agent.
- A closed lane is one 32 px row (44 px on a phone): status dot, agent name, model in mono, the current step sentence, time and tokens in mono, a stop icon button. **One lane is open at a time**; open, it shows the answer in the normal message layout. Lanes are split by a 1 px `{colors.hairline}` rule, with no card around each lane.
- Lanes redraw at most every 250 ms while they stream.
- **Compare** ends in tabs (one per answer, underline tabs), never side-by-side columns. One primary button: **Use this answer**.
- The **agent bar** sits in the composer's foot only once there are two agents (the foot keeps its three controls with one). Its mode switch is a segmented control; the agent that can edit carries a pencil, the others an eye.

### Tags, chips and status
- **Tag:** the data colour as text on a 14% tint. Examples: `tag-agent-coordinator`, `tag-agent-revit`, `tag-running`.
- **Chip:** a 24 px `{colors.surface-raised}` pill with a 6 px dot of the data colour, used for context items and counts.
- **Approval card:** a `{rounded.lg}` block tinted with 9% `{colors.data.cyan}` over `{colors.surface}`, no border, 16 px padding and 12 px between its rows; its "Needs approval" tag carries the warning colour.
- **Status:** a dot plus text. `status-ok`, `status-warning` and `status-error` use a filled dot; idle uses a ring.
- **`live-badge`**: red, uppercase, with a steady dot.

### Viewer
- **`float-toolbar`**: overlay panels for tools.
- **Properties card:** a float of 288 px with the element name in `{typography.title}`, a key/value list in label-caps and mono, and actions at the bottom.
- **Clash marker:** a red sphere drawn on top of the model.
- **Selection:** the selected element turns white with a box outline in 3D, and teal ({colors.sheet.select}) on the sheet. A search hit or a cited place on a sheet gets the same teal box; a region the user marks has a teal outline and a light teal fill.

### Data visualisation patterns
| Pattern | Where | Rules |
|---|---|---|
| Metro map | Plugin detail | Lines are agent colours, 2.2 px, with 90° turns at a 9 px radius and a canvas-coloured casing where lines cross |
| Radial network | Knowledge graph | Group arcs dotted in the group colour; curved links at 55% opacity; hover lights up one node's links and dims the rest to 8% |
| Isometric stack | Agent run | One plane per agent, tinted 8%; messages are vertical lines with cube ends; a pending message is dashed red; an event table sits below as the readable source |
| Dot matrix | Rollout per PC per day | 2 px radius cells; categorical by version; red only for failures |
| Revision cloud | Approvals, markups | A scalloped `{colors.data.red}` outline around what needs a decision |

## Do's and Don'ts

### Do
- Do use a data colour only when it maps to an agent, system, state or value, and keep that mapping the same on every screen.
- Do give each view exactly one `button-primary`.
- Do keep the drawing sheet on white with print colours, even in Night.
- Do show the instance name and element count before any model edit, and offer undo after it.
- Do give every diagram a table or list with the same data (the run view has one under the isometric stack).
- Do label every chart axis and group with `label-caps`.
- Do keep text at 4.5:1 contrast or better; `{colors.on-surface-subtle}` is the lightest text allowed.

### Don't
- Don't use gradients, glows, blur/glass effects or coloured backgrounds on chrome. One exception (the owner's call, 2026-12-12, made plainer 2026-12-13): the mini chat window is see-through glass with no title bar, a thin glass rim around two cards (a quiet progress card on the left, a raised chat card on the right), and the app's cyan (`--t3-data-1`, the website's accent) only on its round Send button and the progress ring. It follows the T3Lab design system's `.t3-glass` (`--t3-glass-*`, `--t3-blur-glass`): cards are solid blocks with no border or shadow, and Expand is the "expand" icon of T3 Space Solid (two arrows out to the corners, never the T mark) on a grey pill. The steps in the progress card hang off the state as a tree (the owner's sketch, 2026-12-14): one 1px `--t3-line-strong` line runs down from the state dot and a branch with a `--t3-r-sm` corner reaches each step's dot; the line stays grey and only the dots carry colour.
- Don't use red for anything except errors and clashes.
- Don't put a coloured border around a whole card or a coloured bar down one side of a tile. Tint the icon or the tag instead.
- Don't build KPI walls of big coloured numbers. Show facts as a quiet label and value row.
- Don't dye chart labels in the series colour. Labels stay ink; a swatch beside them identifies the series.
- Don't use middle dots or arrows as separators in text. Write "Opus 5.5, high", not "Opus 5.5 · High".
- Don't nest a card inside a card inside a tile. Two levels is the limit.
- Don't use caps outside `label-caps`, and don't use the mono font for prose.
- Don't animate layout, counters or decorative elements.

## Iteration Guide
1. **Token files:** the T3Lab design system repo (thanhtranarch/t3lab-designsystem) is the source of truth. The app loads its pinned copy, `design/t3lab-designsystem/tokens.css` (from `foundations/tokens.json` there) and `harness.css`; change them in that repo and run `node scripts/sync-design-system.mjs <ref>`. Keep this file's front matter in step with it.
2. **Component names:** refer to components by their `components:` key, and add states as sibling keys (`-hover`, `-selected`).
3. **Linting:** run `npx @google/design.md lint DESIGN.md` after edits.
4. **Screenshots:** check every change in both themes, at 1600 × 960 and at 860 px wide.

## Known Gaps
- Hover styles are not yet gated behind `@media (hover: hover)`.
- The radial graph and metro map still need keyboard focus on nodes.
- Data colours in Paper are not yet tested for colour blindness.
- No empty, loading or skeleton designs yet for the Knowledge and Runs views.
- The real PDF renderer (pdf.js) and the live Revit stream are simulated in the prototype.
