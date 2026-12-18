# Retrain and roll back the local model

A local model can learn from your own work: the runs you approved and the recipes you saved. This page says what T3Lab Harness does today, when retraining is worth it, and how to go back to the model you had.

Training itself is not in the app yet. The app prepares the data and measures the result; the training runs outside it.

## 1. Allow it

Open **Settings → Learning** and turn on **Use my approved runs to improve the local model**. It is off by default. Only runs you approved are used: an answer you rated up, or a run whose change set you applied yourself.

## 2. Export the training data

With the setting on, **Training data → Export to a file** writes a JSONL file in the data folder, under `training`. The app shows how many examples it wrote, how many private items it removed and how many it left out.

- Names, file paths, e-mail addresses, element ids, GUIDs and project names are removed first.
- Each example keeps its tool calls, so the model learns which tool to call with which arguments.
- Your saved recipes become examples too.
- An example that shares text with the offline BIM eval set is left out. The eval set must stay unseen, or the score after training would not mean anything.

Nothing is sent anywhere. Read the file before you give it to anyone.

## 3. When to retrain

Retrain when one of these is true:

- You have many new approved runs since the last training (for example a few hundred), most of them for the tools you use every day.
- The model often calls the wrong tool, or the right tool with wrong arguments, in your work.
- The add-ins have new tools that the model does not know.

Do not retrain for one bad answer. Rate it down instead: the learning review and Auto learn from that without training.

## 4. Check the new model

Before you use a new model every day, measure it on the offline BIM eval set and compare it with the model you have:

```bash
pnpm eval:bim --account <account> --model <new model> --note "<this PC>"
```

The result gives a score per task group and per model slot (main, helper, vision). Use the new model only when its score is the same or better on the groups you care about, and in particular on **Tool use** and **Tool-call exactness**.

## 5. Roll back

Keep the model you had until the new one has proved itself. To go back:

- In **Settings → Local model → Model slots**, pick the old model again for the slot.
- In a chat, pick the old model in the model menu, or turn Auto back on.
- With a model pack, **Remove** the new pack. With Ollama, keep both models and pick the old one.

Nothing else changes: your chats, memories, skills and recipes do not depend on the model.
