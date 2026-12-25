# Share what you learn with the team

When you accept a skill or a memory that an agent proposed, T3Lab Harness can offer it to your team lead. The lead reviews it. Only when the lead applies it does everyone else in the team get it, through the team folder (Settings → Team).

## Turn it on (members)

1. Open **Settings → Team**. Team sync must be on, with a team folder, and your role must be **Follow**.
2. Turn on **Offer what I accept to the team lead**.

From now on, a skill or memory you accept is written to the team folder as an offer. Nothing else changes on your PC.

What is offered:

- Your own skills (not project skills: those already travel with the project folder).
- Memories in use. A memory of a project goes only when that project is linked to the team in Settings → Team.
- Recipes are not offered: they are saved in the project folder, which the team already shares.

What is never offered: keys, passwords, tokens, or a folder path of your PC. An item that holds one stays on your PC.

## Review offers (lead)

On the lead's PC (role **Publish**), each sync reads the offers:

- A skill shows in the skill proposals as **Team · <name> (<PC>)**, with the changes against the lead's own version.
- A memory shows as a proposed memory.
- Settings → Team says how many offers wait.

Apply it, and team sync publishes it to every member. Reject it, and the offer is removed. An offer that was edited in the folder by hand is not used and is listed under the last sync's problems.

## Roles in the team

The team's Owner can put a file `roles/roles.json` in the team folder. It names the Owners, the Leads of each discipline (for example `mep`) and the Viewers. Everyone else is a Member. Who you are comes from your Microsoft 365 sign-in (Connections → Microsoft 365).

With the file:

- **Settings → Team** shows your role as a chip, for example **Lead · MEP**, and a **People** list. Only the Owner changes the list.
- Only a Lead or an Owner can set the role **Publish**. A Member offers, as above. A Viewer offers nothing.
- A PC that follows takes a team item only when a Lead or an Owner wrote it. Other items are listed as **Not from a lead** and are not used.
- A Viewer's PC only reads. This holds for its agents too.
- An action your role does not allow shows a lock and two words, for example **Lead only**.
- Each row in **Connections → Apps & MCP** and each web chat connection shows one word: **Read**, **Propose** (changes wait for your OK) or **Apply**. It is the most that connection may do under your IT policy and your role. This word shows without a roles file too.
- A Viewer only reads task cards. A Member works on them. Only a Lead or an Owner gives a card to a person, sends a nudge, or changes the assistant's sources and zones.
- A Viewer cannot turn on desktop control, web chats, external agents, Builder tools or agent teams.
- The Owner can turn functions off for the whole team in the file, for example `"features": { "disable": ["schedules"] }`. **Settings → Features** then shows **Off for the team**. Update the app on every PC first: an older app does not use a file with this line. The list does not hold team sync, phones, CLI access, learning or the week reminders.
- A project can narrow your role in that project only: see `people` in the [project file](project-file.md#people-of-the-project).
- **Settings → Activity** shows a Role column ([Activity](audit-log.md)).

Without the file, or when the file has a mistake, everyone is a Member and nothing is limited. Settings → Team then says why the file is not used.

Roles are team rules. They are not a security lock: on your own PC you can change the program's files. Your IT policy always wins over a role.

## If your IT team manages the app

When the IT policy turns team sync off, nothing is offered.
