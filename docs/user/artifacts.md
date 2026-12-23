# Artifacts

An **artifact** is a piece of content an AI agent makes for you in a chat and that you will want to keep or reuse: a report, a table, a chart, a diagram, a small page or a script. It shows as a card in the chat and opens in a panel beside it. It keeps its versions, so you can go back.

An artifact is not part of T3Lab and does not change your model or your files. It cannot call any tool.

How it is built: [docs/architecture.md](../architecture.md) section 5.9.

## What an agent can make

| Type | What it is | How it shows |
|---|---|---|
| Markdown | A report with headings, lists, tables and code | A page. Links show their text and address; they are not clickable. |
| Code | A script, with its language | Code with a Copy button |
| CSV | A table with a header row | A table. **Copy** pastes it into Excel. The first 5,000 rows and 50 columns are shown; a note says how many are hidden. |
| SVG | One chart or drawing | A picture |
| Mermaid | A diagram (flow chart and others) | A drawn diagram |
| HTML | A small page or calculator | A page, with scripts only if you turned them on (see below) |
| Family | A Revit family spec (`t3lab.familyspec/1`) | A form with each parameter, its value in mm and its source, and a plan and a front view. Values marked assumed are yellow. An edit in the form is a new version |

Limits: one version holds up to 256 KB of text (Mermaid: 32 KB). A chat holds up to 200 artifacts, and each keeps its last 50 versions. Images inside an artifact must be embedded in it; an artifact cannot load anything from the internet.

Text that looks like a key, token or password is refused, so an agent cannot put one in an artifact.

## Ask for one

Ask the Assistant in plain words, for example "make the door schedule for level 2 as a table I can paste into Excel". The Assistant creates it without asking you first, because an artifact changes nothing outside the app. Claude Code and Codex, when they run from T3Lab, can make artifacts in the same chat too.

To change it, ask for the change. The agent makes a new version; the old one stays.

## Ask for a Revit family

Type `$revit-family` with what you need, or just ask "create a family for a 600 x 450 wash basin" (or "tạo family …"). The agent opens the family form first, then fills it: values come from the maker's datasheet when you put the PDF in the project folder (each with the file and page), and anything it cannot find stays **assumed**. Check the assumed values and edit them in the form. Building the .rfa in Revit from the form is a separate step that is not available yet.

## Open a code block as an artifact

Under a code block in an answer whose language is `html`, `svg`, `mermaid`, `markdown` or `csv`, press **Open as artifact**. It makes an artifact from that block, written by you, and opens it in the panel. Press it again on the same block while the chat is open and it opens the same artifact. Other languages have no button.

## The panel

- **Versions:** the arrows move between versions; the line shows "v2 of 3" and who wrote it. On an older version, **Restore this version** makes a new version with that text.
- **Preview / Source:** switch between the drawn result and the text (for types where both make sense).
- **Copy:** copies the text of the version you see.
- **Save as file:** saves the version as a file you choose. An HTML page is saved with a rule that blocks the network. Before saving it, the app warns you that an AI model wrote the page and that it runs scripts when you open it in a browser.
- **Save as PDF:** for Markdown artifacts only.
- **Full screen:** makes the panel fill the window.
- **Delete** (in the "More" menu): removes the text of every version. The chat keeps a card that says Deleted. It also removes the text from the stored record of the agent's calls in that chat. This cannot be undone.

The panel opens by itself when an agent makes an artifact while you are in the chat, unless you closed the panel before.

## Save into the project folder

An agent can also ask to save an artifact as a file in the project folder (for example `docs/report.md` or `schedules/doors.csv`; a path ending in `.pdf` makes a PDF of a Markdown artifact). This works like any file the Assistant writes: in **Auto** and **Accept edits** it is written at once and you can Undo it; when your organization's policy sets **Ask**, the file waits in the change set until you review it and press Apply. It needs a project folder.

## Scripts in HTML artifacts

**Settings → General → Artifacts → Run scripts in HTML artifacts** is **off** by default. Off, an HTML page is shown without scripts, so a calculator will not calculate. On, the page runs its scripts in a sandbox with no network and no access to T3Lab or your files. One risk stays: a page with scripts could still send what it shows, or what you type, to the internet over WebRTC, which the sandbox cannot fully block. Turn it on only if you trust the agents that write artifacts, and never type a password or key into an artifact. The app asks you to confirm when you turn it on.

## Check the sandbox

**Settings → About and updates → Diagnostics → Artifact sandbox check** runs a set of attack pages in the artifact frame, in this window, and counts any request that reached the Core. All rows must pass. Run it after an update of Windows or WebView2.

## What is not proven yet

- The sandbox check has been written and tested with automated tests, but **it has not been run on Windows with WebView2**. That run is the owner's and is part of the release steps ([docs/release.md](../release.md)). Until then, treat HTML artifacts with scripts as untested on Windows.
- On a paired phone you can open an artifact, but HTML scripts never run there, and **Delete** and **Restore this version** are at the PC only.
- Not built: React artifacts, a list of all artifacts of a project, sharing an artifact with the team, and artifacts from batches or scheduled checks.
