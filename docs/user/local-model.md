# Free local model

T3Lab Harness can use an AI model that runs on this PC. What you type, your drawings and your model data then stay on the PC. A local model costs nothing to run, but it is smaller than a cloud model: it is good for short jobs and simple tool calls, and slower on a PC without a graphics card.

Open **Settings → Local model**. The page is in English and Vietnamese. If your organization turned local models off, the page says so and nothing can be downloaded.

## Choose: local, cloud or both

At the top, **AI on this PC** has three choices:

- **Free local model**: everything runs on this PC.
- **Cloud account**: a model from Anthropic, OpenAI, Google or another provider, with your key.
- **Both (local first, cloud for hard tasks)**: the local model answers first. When a task is too hard for it, Auto offers to move the chat to a cloud model and asks you before it does.

The page shows the memory of this PC and the model that fits it. The first-run **Welcome page** shows the same choice in its **AI** step.

## Model packs

A model pack is a model and its files. The list of packs comes from the newest T3Lab release, or from a folder your IT team gives you. No model is built into the app.

- **Check for packs** reads the list. No T3Lab release has the list yet, so today use **Import packs** or a model server such as Ollama. Each pack shows its licence, the memory it needs and its size. A pack that is too big for this PC, or that your organization does not allow, says so.
- **Download** fetches one pack at a time. You can **Pause** and **Resume**. Downloads also pause on a metered network. **Download limit** caps the speed (0 = no limit). The rail shows the download in percent. **Remove** deletes a pack.
- **Import packs** reads packs from a folder, a .zip, a network share or the Team sync folder. No Internet is needed. Every file is checked before it is used.

Packs download only when you click. The **Starter** pack is the small first model; **Background** packs are offered after it; **Optional** packs only on your click.

The **built-in runtime** runs a downloaded pack with no other program. It is part of the knowledge worker: turn it on in **Connections → Apps & MCP → Knowledge worker → Built-in local chat model runtime**. You can also use a model server you already have, such as Ollama, LM Studio or llama.cpp (see [Add a model](models-and-providers.md)).

### Ollama

If you use Ollama, the **Ollama** part of the page can download a model into Ollama by its name, and make a copy of it with a larger context. Ollama loads 4,096 tokens by default, which is too few for tool calls; the page suggests a context for this PC.

## Loading and memory

A model must be loaded into memory before its first answer. Under **Loading and memory**:

- **Load the model when a chat opens** (on by default): the first message has no load wait.
- **Keep loaded while a chat is open** (20 min by default) and **Keep loaded after other work** (5 min): after this time the model is unloaded and its memory is free again.
- **Offer a cloud model after** (90 s by default): when the first word of a local answer takes longer, the chat offers a cloud model. 0 turns this off.
- **Load a model now** loads one at once, for example before a meeting.

With the **RAM guard next to Revit** on, the app does not load a model that would leave Revit too little memory.

## Model slots

**Model slots** give each kind of job its own model, so small models do the small jobs and the big model is loaded only for the chat:

| Slot | Job |
|---|---|
| Router | Sorts a message to the right agent or tool set |
| Embedding | Turns text into vectors for knowledge search |
| Reranker | Puts the best search passages first |
| Helper | Short jobs: titles, summaries, the learning review |
| OCR | Reads scanned pages |
| Vision | Reads tables, title blocks and pictures |
| Main chat | The chat and tool calls |
| Speech | Voice to text |

Pick a model for a slot, and how long it stays loaded. A slot with no model uses the next one: router → helper → main, OCR → vision → main. Next to Revit, a slot that needs room unloads the main chat model first.

What the slots do today:

- **Helper**: the learning review uses it when no review model is set (Settings → Learning). When the helper runs on this PC, Settings → Learning offers to turn the review on, as it costs nothing. The project assistant asks it to sort cards its rules left in *Unsorted* (see [Project assistant](project-assistant.md#how-well-it-sorts)).
- **Vision**: when it is a model on this PC that reads images, **Read with AI** on a drawing set offers it as the page reader, with no consent step, as the pages do not leave the PC.
- **Reranker**: knowledge search can rerank with an installed rerank pack. In a knowledge base's search settings, choose **Built-in reranker on this PC**.

## Local first in Auto

In **Improve → Agent router**, **Local first** builds the Auto pool from your servers' live lists: the models on this PC first, then the cheapest and the strongest cloud model. **Use local first in Auto** on the Local model page does the same. Moving a chat to the cloud still asks you first.

When a local answer does not start in time (see **Offer a cloud model after**), the chat says the local model was too slow and offers the cloud.

## Local-only projects

For a project whose data must not leave the office, open the project's settings and turn on **Local only**. Chats of that project then use local models only: Auto picks only from this PC and the office network, nothing falls back to the cloud, and a cloud model cannot be picked.

## Small models

A local model with a context of 32,000 tokens or less gets a lighter load: fewer tools per request (those that match your message and those the chat used, up to 12; it can load more), shorter tool descriptions, one or two examples from your project's saved recipes, and no Code Mode scripts. This happens by itself.

## For IT

The IT policy file can turn local models off, limit which packs may be installed, and allow packs only from a share. See [docs/it-deployment.md](../it-deployment.md).

## Improve the local model

See [Retrain and roll back the local model](local-model-retrain.md).
