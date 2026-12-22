# Improve the harness

The model stays the same; the text around it gets better: its instructions and the guidance for each tool.

1. Open **Improve** and save a profile (provider and model).
2. Read the line under **Improve the harness**: how many runs, about how many tokens, and the cost. The tokens are unknown until this model has run the eval set once. Cost needs a price for the model.
3. Set a **token limit** if the suggested one does not suit you. At the limit it stops and changes nothing.
4. Press **Improve the harness**.
5. Read the proposal: each change, whether it was kept, and the run that shows why. Dropped changes and the reason are listed too.
6. Press **Apply**, or **Dismiss**. **Undo** in the profile card goes back.

**Measure 3 times** runs the hidden questions with the old and the new harness, three times each. One run can be luck.

## What it never does

- It does not change permissions, the IT policy or review before apply. A change that mentions them is dropped.
- It does not write to your files or use the web: the runs use a small sample project.
- It does not run on a personal subscription. Pick a local model or an API account.
- It does not show the optimizer 6 of the 16 questions. A proposal that scores lower on those is never marked best.

With a cloud model, the eval questions, the sample project and the instructions go to that provider. Your projects do not.
