# Scheduled checks

A scheduled check runs the checks of a project at a set time, for example every night at 02:00, while nobody is at the PC. It does not change anything. When it finds a problem, it leaves a question for you. In the morning you open **Needs you**, read the questions and pick an answer.

Open it from the rail (**Scheduled checks**) or from the project menu (**Scheduled checks**). A scheduled check belongs to one project, so choose the project first.

## What happens in one run

1. **At the due time** the app checks that it may run: the IT policy allows it, the agent and the model are still available, the project folder exists, and, for a model, the program (for example Revit) is running with that model open. If one of these fails, the run is **skipped** and the reason is shown in **Recent runs**. T3Lab Harness never starts Revit and never opens a model.
2. **Checks.** The project's checks run on the whole folder or model. No AI model is used for this step. Each check that fails becomes one question.
3. **Agent step (optional).** An agent reads the model or the files and can file its own questions. It can only read: it cannot write, run code or ask you questions that wait for an answer.
4. **End.** The run ends with a short result: how many checks failed, how many questions, how many tokens.

If the same problem is found again the next night, the app does not ask a second question. It counts it on the open question ("Found in 2 runs"). When a later run finds the problem gone, the question is withdrawn.

## It runs only while the app runs

Schedules run only while T3Lab Harness runs. While at least one schedule is on, closing the window keeps the app in the tray (near the clock), so it can still run at night. If you quit the app from the tray, or turn the PC off, nothing runs.

If the PC was off or asleep at the due time, the setting **If the PC was off at that time** decides what happens:

- **Run once when it is back (within 12 h):** one run starts when the app is back, if the miss was less than 12 hours ago. Several missed nights give only one run.
- **Skip that run:** the missed run is shown as skipped.

## The editor

Press **+** to add a scheduled check, or pick one in the list to edit it.

| Field | What it means |
|---|---|
| **Name** | A short name, for example "Nightly model check". |
| **When** | **Daily** at a time on the days you tick, or **Every N hours** (1 to 24, counted from the start of the last run). The time is this PC's time. |
| **If the PC was off at that time** | Run once later, or skip (see above). |
| **Target** | **Project folder** (file checks only) or **Open model in** Revit or another program. You can name a **Document**; then the run starts only when that model is open. |
| **Checks** | All checks of the project, only the ones you pick, or none (agent step only). You add and edit checks in the project settings. |
| **Agent step** | Optional. Pick an agent, a provider and a model from the live list, and write the **Task**. Only the assistant and agents with **Can be delegated to** are listed. Agents that sign in with a Google account are never listed. |
| **Limits per run** | Tokens, minutes, cost (USD, optional) and the number of questions one run may file (at most 10). |

The switch next to the name turns the schedule on or off. **Run now** starts one run at once, with the same checks before it starts. **Recent runs** shows each run: when it was due, the result and the time it took.

## Needs you

**Needs you** lists the questions that scheduled checks left for you, from all projects, newest first. Each question shows the schedule, the text, when it was asked and when it expires (after 7 days without an answer). Use **Open** and **Closed** to switch between open questions and the ones that are answered, muted, dismissed, expired or withdrawn.

For each question you can:

- **Pick an answer.** A check question has three answers:
  - **Open a chat to fix** starts one run in the schedule's chat with the task to fix the problem. This run uses the chat's own permission mode. In **Auto** (the default) changes run without asking first, except deletes and the other calls that always ask (see [Permissions and approvals](permissions-and-approvals.md)).
  - **Ignore for 7 days** closes the question, and the same problem is not asked again for 7 days.
  - **Not a problem** only records your answer.

  Questions from the agent have the answers the agent gave. You can add a **Note** to any answer; the chat run gets it too.
- **Open chat** opens the schedule's chat, where you see what the run did.
- **Select in Revit** (or another program) selects the elements of the question in the open model, so you can look at them.
- **Mute** closes the question for 1, 7 or 30 days. The same problem is not asked again until then.
- **Dismiss** closes the question without an answer. The next run may ask it again if the problem is still there.

A question can be answered only once. If someone else answered it first, the app says who and when.

Every answer, mute and dismiss is saved in the audit log with who did it and when.

## The IT policy switch

Your IT team can turn scheduled checks off for the whole PC with the `schedules` setting of the policy file (see [docs/it-deployment.md](../it-deployment.md)). When it is off:

- no scheduled check runs, not at its time and not with **Run now**; each due time is shown as skipped ("turned off by your organization's policy");
- you can still see and edit your schedules;
- the app does not stay in the tray for schedules.
