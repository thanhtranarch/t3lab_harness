# Prompt links

A prompt link is a `t3lab://` address that opens T3Lab Harness with a new chat and a **draft** already typed in the composer. A BIM manager can post "Run the door check" as a link in Teams, in an email or in the BIM execution plan. Each engineer opens it in their own Harness, reads the draft and decides.

**A link never sends anything by itself.** It does not press Send, start an agent, approve a tool, or change a setting or a permission mode. It only fills the composer. Above the draft a banner says **Opened from a link — check before sending**.

## Open a link

Click the link in any program that opens `t3lab://` addresses. If T3Lab Harness is already running, the running window comes to the front with the draft (a second copy of the app is not started). If it is not running, it starts and then shows the draft.

Then read the text, change it if you want, pick the agent and model you want, and press **Send** yourself. To drop the draft, press **×** on the banner and clear the composer.

If the new-chat composer already held text, the link's prompt is added below it. Your own text is never replaced.

## What a link can carry

```
t3lab://new?prompt=Run%20the%20door%20check%20on%20level%202
t3lab://new?prompt=Run%20the%20door%20check&project=Riverside%20Residences&agent=claude-code
```

| Part | What it does |
|---|---|
| `prompt` | The draft text. Required. |
| `project` | Opens the draft in that project. It must be a project of this app, by name (any capitals) or id. An unknown project, or a name shared by two projects, is ignored and the banner says so; the draft opens in your current project. |
| `agent` | A suggestion only. The banner names the agent; the agent picker in the composer is not changed. |

Everything else in the link is ignored, including a repeated `prompt`, `project` or `agent` (the first one counts). There is no parameter that sends, sets a permission mode, picks a model or changes a setting.

## Limits

- The prompt is cut at **4,000 characters**; the banner says when it was cut.
- Control characters and invisible text-direction characters are removed. Line breaks and tabs stay.
- A link longer than 16,000 characters, or with an empty prompt, is not opened; the banner says why.
- Only `t3lab://new?…` is understood. Any other `t3lab://` address is refused.

Treat a link like any text from somebody else: **read the draft before you send it.** A link can say anything in its prompt.

## Make a link: Copy as link

When the composer holds text, open the **+** menu of the composer and pick **Copy as link**. The link carries the draft, the project's name, and the agent when it is not the built-in Assistant or Auto. Paste it where you want to share it. Attachments, images and `@` chips are not part of a link. A long draft is cut to what fits and the note under the composer says so.

Project names travel between PCs better than ids, so a link made here opens in the same-named project on a colleague's PC when they have one.

## Where it works, and what is not tried

- The Windows installers (NSIS for the current user, MSI for all users) register the `t3lab://` address from the `deep-link` setting in `tauri.conf.json`; the MSI template (`wix/main.wxs`) already writes the registry keys for it. Nothing of this is tried on Windows yet: the registration, a click from Teams, Outlook and a browser, and the "second start passes the link to the running app" path. Run those checks before a release.
- The **Microsoft Store** package is not set up for links yet; do not expect them to open the app from that install.
- Linux and macOS builds use the same Tauri setting and are not tried either. A development build on Linux and Windows registers the address itself when it starts.
- A browser or a chat program may show its own "open this app?" question first. That is the program's, not T3Lab's.
