# BIM eval set: results

Measured runs of the offline BIM eval set ([README](README.md)), one row per model and machine.
Each cell: mean score of the group (items fully right / items). "First token" and "tokens/s" are
medians over the items; tokens/s needs a server that reports token usage. The machine column is
the PC that ran the command; for a server on the network, `--note` says what the server is.

The table is built from `results/*.json` by `pnpm eval:bim --table` (the runner does it after
each run). Do not edit it by hand.

<!-- results:start -->
No runs yet. Run `pnpm eval:bim --account <id> --model <model>` and commit the file it writes to `evals/bim/results/`.
<!-- results:end -->

## How to read it

- A score is only comparable within one version of the set (`set.json` → `version`).
- Local models: run on the PC or server people will use, and say the GPU in `--note`.
- CPU-only guidance (docs/architecture.md 4.6) is written from these rows once there are some;
  until then it is an assumption.
