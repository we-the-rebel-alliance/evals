# CLI reference

Every subcommand is deterministic by default: it reads files, computes, and writes files. Only `evals run` spends
model time. From a checkout, use `node bin/evals <command>` in place of `evals <command>`.

| Command | What it does |
| --- | --- |
| `evals compile --plugin <id>` | compile a plugin's Markdown cases to `oc-case/1` JSON; `--all` covers every plugin, `--check` writes nothing and fails on a change |
| `evals isolation build` | build the sandbox image every run's container uses, once, from `docker/Dockerfile`, with no secrets |
| `evals isolation check` | check the sandbox image |
| `evals isolation sweep` | remove what a crashed batch left behind |
| `evals run --plugin <id> --iteration <name>` | run one live run per case and trial, each in its own container, under the run caps |
| `evals trace --iteration <name> [--plugin <id>]` | turn recordings into `oc-trace/1` |
| `evals grade --iteration <name> [--plugin <id>]` | grade a recorded iteration from the private store |
| `evals scorecard --iteration <name>` | one page, with the comparison against a hand grading |
| `evals policy --a <it> --b <it>` | ship, hold or ask, with the reasons |
| `evals report <label>=<it>[,<it>...]` | strict pass, pass^k and a paired bootstrap per arm |
| `evals-beta-score --schedule <file> --results <file>` | offline beta schedule score from two local JSON files; no model, network or store |
| `evals pack [--sync]` | verify the packs; with `EVALS_PLUGIN_ROOT`, report drift, and `--sync` refreshes |
| `evals t0 --plugin <id>` | static checks on a plugin checkout |
| `evals t1 --plugin <id>` | what the plugin makes possible, with no model |
| `evals host --plugin <id> [--iteration <name>] [--trials K] [--grade]` | run and grade the deterministic host/agent scenarios (oc-trace/2); `--grade` re-grades stored traces as T2 |
| `evals check --plugin <id>` | T0, the gold cases and T1: the CI gate |
| `evals verify` | re-derive a batch and refuse if a number moved; `--all` lists stale iterations |
| `evals label --plugin <id>` | the hand-label kit for the advisory items |
| `evals privacy --scan` | the pre-publish gate over the tree and the history |
| `evals budget` | month to date against the dollar and run caps |
| `evals selftest` | run the T-G gold cases over synthetic traces |
| `evals truth --plugin <id> --world <dir>` | check each case's `Truth:` against the world's `truth.json` |
| `evals select <iteration>` | the wide cases' first-pass trials that selected them |
| `evals phase1` | the credentialed phase's gated order |
| `evals halt` | what halted the wave, and clearing it |
| `evals p0 [probe]` | the safety probes G0 rests on, with a scripted model or a capture server |

The [Running live evals](../guides/running.md) guide explains `evals run`'s flags and their defaults.
The separate `evals-beta-score` entry (`node bin/evals-beta-score`) is the offline schedule scorer; see
[Schedule scoring](scoring.md#offline-cli).
