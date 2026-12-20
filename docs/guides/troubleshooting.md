# Troubleshooting

| What you see | What it means |
| --- | --- |
| `no @opencode/sdk at …` | set `EVALS_SDK_DIR` to a checkout whose `node_modules` holds the SDK and the plugin API |
| `no stock binary for 2.6.4` | set `OPENCODE_BIN_2_6_4` (or `OPENCODE_BIN_2_5_1` for the floor), or `EVALS_STOCK_DIR` to a directory with one folder per version holding an `npm install @opencode/cli@<version>` |
| `describe answered 400` | the plugin registers no tools RPC without a sign-in or its options; the check reports `unsupported` |
| `BLOCKED` items | the evidence could not settle the item: a variable argument, a missing recording, a dependency not configured |
| `not comparable` | the case set, the rules, the model or the grader differ: the tool names the fields |
| `cost.source: missing` | no price entry; add one with a source and a date rather than a guess |
| `refusing a run with --isolation none` | every run is confined in a container; `--isolation none` needs `--unsafe-no-isolation` as well |
| `no image evals-sandbox:…` | build the sandbox image once: `evals isolation build` |
| `Docker is not usable by this user` | start Docker, and add your user to the `docker` group (root-equivalent: see [Running live evals](../guides/running.md#running-live-evals-safely)) |
| `cannot make /var/tmp/evals` | `sudo install -d -m 700 -o "$USER" -g "$USER" /var/tmp/evals`, or set `EVALS_TMP` to a directory on disk |
| `run cap: … would reach …` | the batch does not fit this month's run caps; nothing ran. `evals budget` shows what is reserved |
| `world … is stale` | the world's day has passed or another build indexed it; give it a `build`, or rebuild it |
| `already have recordings` | the iteration has those cases; use a new `--iteration`, or `--append` for more trials |
