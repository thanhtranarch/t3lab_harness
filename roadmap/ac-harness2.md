# Appendix AC — Harness² (Google Research): what T3Lab Harness can take from it

Research note and plan, 2026-12-18. Status: **phase 1 is a go** (QHX1, 2026-12-22); see AC.8 for what
is built. Owner questions in AC.7.

Sources read: the project page https://harness2.github.io/, the paper "Harness2: Recursive Agent
Harnessing for an Open World" (arXiv:2610.14224v1, CC BY 4.0; the HTML version, about a quarter
read word for word, the rest from a summary), the repository https://github.com/google-research/harness2
(Apache-2.0) and its `docs/EXPERIMENTS.md`. Appendices D, F and H of the paper (implementation,
limitations, prompts): F and H were read before HX03; D was not.

## AC.1 What Harness² is (short)

- The model stays **frozen**. What changes is the **harness**: K editable files around the model.
  The paper uses K = 8: system prompt, guardrails, memory, skills, tool guidance, scripts,
  subagents and a middleware plugin.
- **Task level (Propose–Probe–Compose)**, per task:
  1. *Reference*: run the agent on the task with the current harness.
  2. *Propose*: two candidate harnesses, written separately: an **invariant** one (planning, tool
     use, context, delegation: faults that recur in every domain) and a **domain** one (knowledge,
     procedures, constraints of this domain).
  3. *Probe*: run each candidate on the same task with the same model and settings. Compare it
     with the reference ("better / same / worse" per fault). This is not a correctness check.
  4. *Compose*: a composer reads all the evidence and merges, revises or drops each change. Every
     decision must name a concrete observation. Then the composed harness runs once more.
  - Width: `k` parallel compositions, then a selector picks one answer **without seeing the
    harness that made it**. Depth: `k` steps in a chain.
- **Harnessing level**, after each task: a reflector keeps a lesson only when the probes support
  it, and writes it to a **library** (an executable harness, an `EXPERIMENTS.md` entry with when it
  applies, the lesson and its evidence, and an index). The next task starts again from the base
  harness, but Propose may reuse library entries. There is one library per domain.
- **No ground truth while it improves**: graders and rubrics are hidden from the improver. Scores
  come afterwards.
- **Results** (mean of 3 runs): WorkBuddy-Bench +5 to +11.5 points with one step, +3 to +4 more
  with k = 5. JobBench +4.5. LAB (legal) +11.8 pp on GLM-5. Ablation: without the library
  −3.1, without domain scoping −2.9, without composition −1.6.
- **Limits they state**: run variance and shared model bias. Changes are not guaranteed correct or
  transferable. A weak candidate once won selection (54 → 26). A false premise spread to every
  candidate (−2 to −11). There are no dollar costs, but each task costs several full runs. The
  executor had **unrestricted web, and Codex ran with its sandbox off**: in one run, an agent
  downloaded its own grading rubric.
- **Code**: Python 3.12, Linux, `uv`. It is a CLI and benchmark runner (`harness2`, `harness2-demo`,
  `harness2-judge` …), not a library with an API. Model-backed runs need Vertex AI. The
  maintainers call it "not an officially supported Google product".

## AC.2 Verdict

**Do not embed the code; port the method.** T3Lab is TypeScript on Windows, and Harness² is a
Linux Python research runner. Its sandbox and web assumptions are the opposite of ours. The
method, though, fits what T3Lab already has, and it fills real gaps:

| Harness² | T3Lab today | Gap |
|---|---|---|
| Harness = 8 editable files | `AgentProfile` in Improve: model, reasoning, `instructions`, `maxSteps`, `toolResultChars` (`packages/protocol/src/improve.ts`) | Only one text field. Skills, memory and tool guidance live elsewhere and are not optimised together |
| Propose (two scopes) | Optimizer `search` (one setting at a time, fixed `TACTICS`) and `model` (`apps/core/src/improve/optimizer.ts`) | No invariant/domain split, no reasons tied to evidence |
| Probe on the same task, behavioural contrast | Eval runs with checks (`contains`, `regex`, `tool_used`) over 16 BIM cases | Only a score. No per-fault contrast with the reference trajectory |
| Compose with evidence | A candidate wins if it is at least as accurate | No merge of parts of several candidates |
| Library + `EXPERIMENTS.md` | Learning review (1 memory + 1 skill proposal per run), skill versions, scorecard | Lessons have no evidence attached and are not reused by the optimizer |
| Hidden grader | Hold-out fingerprints for training export (`evals/holdout.ts`) | The optimizer sees the eval checks it is scored on |
| User in the loop | Every change is a proposal; apply with undo | (T3Lab is already stricter: keep it) |

Expected gain: smaller than in the paper. Our eval set is small (16 cases), and BIM tasks are
mostly tool reads, where good tool guidance matters most. The biggest wins should come for a
**small local model** (Appendix Q), like GLM-5's +11.5 in the paper.

## AC.3 Safety rules (fixed before any build)

1. **Guardrails are never editable.** The permission engine, IT policy, the never-list of the web
   connector and review before apply are code, not prompt. No harness component may describe or
   change them, and a candidate that tries is dropped.
2. **Probes never write.** A probe runs with read tools only. Write tools run as `dry_run` /
   preview (Revit `preview_token`, change sets staged and then thrown away). Nothing goes to a
   live model, file or connector. Probes run on the sample project of the eval set, or on a copy.
3. **No web in probes** unless the case needs it, and never to the eval data or the repository
   (their lesson: the rubric download).
4. **No unattended runs on a person's subscription** (rule 4.3.6): only the native agent with an
   API account or the local model. Never ACP/Codex/Claude Code subscriptions.
5. **The improver does not see the scoring checks** (a hidden split, AC.4 HX07). Like the
   training export, the library may not contain eval text (reuse the hold-out fingerprints).
6. **Everything stays a proposal**: diff per component, apply with undo, an audit row per apply
   and roll back. A cost cap per improvement, shown before it starts.

## AC.4 Plan

Phase 1 is the offline loop on the eval set (no real tasks). Phase 2 adds a lesson library. Phase
3 starts from real runs.

| Id | Title | Phase | Tier | Depends on |
|---|---|---|---|---|
| HX01 | Protocol: `HarnessBundle`, the editable parts (instructions, tool guidance per tool or server, skills on/off and text, memories on/off, subagent presets), version and per-component diff; `AgentProfile` becomes bundle + model settings (migration keeps old profiles) | 1 | opus/fable | — |
| HX02 | Probe runner: run one eval case with a bundle under rules AC.3 (read tools, dry-run writes, no web, caps on steps, time and tokens), and return the trajectory (tool calls, errors, retries, final answer) | 1 | sonnet | HX01 |
| HX03 | Propose: two proposers (invariant, BIM domain), each writing a bundle diff with a reason per change; read paper App. H prompts first; local model or a user-picked API model, never a fixed model id | 1 | opus/fable | HX01 |
| HX04 | Contrast and Compose: compare a probe with its reference per fault (better / same / worse, with the trajectory lines as evidence), then a composer keeps, revises or drops each change; every kept change cites its evidence | 1 | opus/fable | HX02, HX03 |
| HX05 | Improve view: "Harness" proposal with a diff per component, its evidence and the eval before/after; apply with undo; cost estimate before starting | 1 | sonnet | HX04 |
| HX06 | Width k: k compositions in parallel, a blind selector (sees answers only); default k = 1 | 2 | sonnet | HX04 |
| HX07 | Hidden split: split the BIM eval set into an improve part (visible to the improver) and a check part (scores only); a proposal must not lose on the check part | 1 | sonnet | — |
| HX08 | Lesson library per domain (Revit, AutoCAD, drawings/PDF, Excel, knowledge): entry = bundle fragment + when it applies + lesson + evidence (case ids, contrast); added only when the probes support it; Propose reads the index; hold-out fingerprint check | 2 | opus/fable | HX04 |
| HX09 | Learning review feeds the library: a flagged real run (`LEARNING_TRIGGERS`) becomes a candidate case (read-only replay of its reads on a copy), not a replay of its writes; the user confirms the case first | 3 | sonnet | HX08 |
| HX10 | Team: share library entries through the Team sync folder (with LM28), read-only for others, "Save as my copy" | 3 | sonnet | HX08, LM28 |
| HX11 | Measure: base vs bundle on the check split for the default local model and one API model, 3 runs each; write the numbers here before phase 2 goes on | 1 | sonnet | HX05, HX07 |

Order: HX01 and HX07 in parallel → HX02 → HX03 → HX04 → HX05 → HX11 (go / stop for phase 2) →
HX06, HX08 → HX09, HX10.

Optional spike before HX03 (half a day, no app change): run `harness2-demo --k 2` (no credentials,
deterministic editors) under WSL to see the real file layout of a harness tree, the
`EXPERIMENTS.md` format and the prompts.

## AC.5 What we do not take

- The Python runner, Vertex AI, Docker benchmarks and their graders.
- Unrestricted web and a sandbox switched off for the executor.
- Automatic adoption of a winner: T3Lab keeps the user's Apply.
- Optimising guardrails (theirs are a prompt file; ours are code, AC.3.1).

## AC.6 Risks

- **Cost**: k = 1 means at least four full runs per case (reference, 2 probes, composed). With 16
  cases that is about 64 runs per improvement. This is fine on the local model, but on an API
  account it needs the cap and the estimate (HX05).
- **Small eval set**: overfitting to 16 cases. The hidden split (HX07) and the 3-run mean (HX11)
  are the guard. Grow the set with BK cases (Appendix T) before phase 2.
- **Variance**: one probe is noisy. The paper has the same issue and calls contrasts evidence, not
  proof. HX06 helps, at a cost.
- **Licence**: Apache-2.0 allows porting ideas and even code with a notice. Benchmarks and
  `third_party/` keep their own licences: do not copy them.

## AC.7 Owner questions

| Id | Question | Default if no answer |
|---|---|---|
| QHX1 | Go for phase 1 (HX01–HX05, HX07, HX11)? | Wait |
| QHX2 | Which model writes the candidates: the local model only, or also an API model you pick? | Local model only; API model optional with a cost cap |
| QHX3 | May a bundle change skills and memories, or only instructions and tool guidance? | Instructions and tool guidance only in phase 1 |
| QHX4 | Spend the half-day WSL spike on `harness2-demo` first? | Yes |
| QHX5 | Share library entries with the team (HX10)? | Later, after HX11 |

## AC.8 What phase 1 does (2026-12-22)

- **Bundle** (`packages/protocol/src/harnessBundle.ts`): instructions and guidance per tool or server,
  the QHX3 default. Skills, memories and subagent presets are not in it yet: nothing may change them in
  phase 1. `AgentProfile` got an optional `toolGuidance`, so saved profiles need no migration.
- **Loop** (`apps/core/src/improve/harness.ts`): reference, two proposers, a probe of each, contrast per
  fault, one composer, then the whole eval set for the result.
- **A fault** is read from the run by code: a failed tool, the same call twice, no look at the project,
  no answer, a failed check of a visible case.
- **Rules in code, not in the prompt**: a change that touches permissions, policy or review is dropped,
  so is one that copies an eval question or answer; a kept change must cite a fault its own probe removed.
- **Hidden split**: 6 of the 16 cases. Their questions and runs never reach a prompt, and neither this
  loop nor the older optimizer may pick a candidate that scores lower on them.
- **Cost at width 1**: 16 + 10 + 10 + 16 = 52 case runs and 3 writer requests, under one token limit.
- **Difference from the paper**: it hides every score from the editors; here they see the failed checks
  of the visible cases, as card HX07 plans. Whether that overfits is what the hidden split measures.
- The WSL spike (QHX4) was not done: it needs the Harness² repository, and the paper's prompts were enough.
- **Improve view (HX05)**: cost line and token limit before the start, the diff per component with its
  evidence, apply with undo; the audit log lists every new profile version.
- **HX11 is built, not measured.** **Measure 3 times** runs base and bundle on the hidden part. The owner
  picks the real model and the limit; until then nothing is known about the gain.
