# Host scenarios

The `agent` host pack evaluates the persistent-agent and project contracts in ADRs 0001 to 0010 without a model,
network or service binary. It extends the harness and pack/trace model with host scenarios:

- a case names a hermetic fixture with `- Host scenario: <name>` and needs no plugin skill;
- a fixture in `fixtures/host/<name>.json` declares initial agents, hosts, projects, grants, rooms and services and a
  list of actions;
- the deterministic in-process host/engine/services model in `src/host/fake.mjs` runs the actions and records the
  observed host state as an `oc-trace/2` trace;
- code-decided `host:` clauses grade that state in the same `oc-case/1` items and verdict pipeline as plugin cases.

## Pack and cases

`packs/agent/pack.json` is a host-scenario pack (`kind: "host"`), not derived from a plugin's `jelly` or
`plugin-contract` declaration. It lists its scenarios, source ADRs and trace version, and `evals pack` verifies
the snapshot, its fixtures and the compiled cases that name them. `evals t0 --plugin agent` runs the same checks
as T0; `evals compile --plugin agent` builds the case JSON; `evals host --plugin agent` runs and grades T1 and, with
`--grade`, re-grades the stored traces as T2.

```sh
node bin/evals t0 --plugin agent
node bin/evals compile --plugin agent
node bin/evals host --plugin agent --iteration host
node bin/evals host --plugin agent --iteration host --grade
node bin/evals check --plugin agent
```

The fixture runner is deterministic: there is no wall clock, model, credential, network or container. A trace head
is `oc-trace/2` with the same head fields as `oc-trace/1` plus `host` (the structured observation) and host
scenario provenance axes (`host_build`, `services`, `caps`). `source` is `fixture`; `host.provenance` records the
fixture name and SHA-256, the model marker `scripted/host-fixture`, the harness version and the ADRs. The private
store keeps the traces under `$EVALS_STORE/traces/<iteration>/<plugin>/` and the verdicts under
`$EVALS_STORE/results/<iteration>/`, as for plugin runs.

## Host clauses

Clauses read the structured `host` object with a path of keys, list indices and `[field=value]` selectors (the same
path syntax as `Truth:`):

| Clause | Holds when |
| --- | --- |
| `host:<path> ==\|!= <value>` | the scalar equals the string, number, boolean, regex or `null`; an absent path satisfies `!=` |
| `host:<path> <\|<= \|> \|>= <n>` | the numeric value compares |
| `host:<path> matches\|not-matches /re/` | a string or any array element matches the regular expression |
| `host:<path> contains\|excludes <value>` | a string contains, or an array has an element containing, the value (or none) |
| `host:<path> present\|absent` | the path is non-null or null/absent |
| `host:count:<path> <op> <n>` | the array at the path has n elements |

A path not present in the trace is `fail` for positive operators and `unverifiable` (the item becomes `BLOCKED`)
when the trace carries no host state at all; a host clause never passes by default. `oc-trace/2` is additive:
existing plugin traces (`oc-trace/1`) and cases are unchanged.

## Fixtures and seeded failures

A fixture is `oc-host-scenario/1`: `name`, `title`, `adrs`, optional `services`, `limits`, `plan` and `baseline`,
`setup` (`agents`, `hosts`, `projects`, `grants`, `sessions`, `memory`, `artifacts`, `rooms`, templates and links)
and `actions` (`turn`, `mint_token`, `claim_check`, `grant`, `revoke_grant`, `role_assign`, `member_remove`,
`engine`, `kill_switch`, `schedule_tick`, `template_validate`, `template_instantiate`, `template_update`,
`room_mention`, `model_call`, `receipt`, `project_bind`, `transfer_owner`, `bootstrap_owner`, `feature_probe`,
`channel_link`, `channel_inbound`, `channel_ask`, `channel_answer`, `restart_host`, `tick`, session and memory
actions). Fixtures hold synthetic test data only; no machine path or credential is allowed.

The runner accepts a `faults` list for seeded failures. Each fault flips one rule (for example `shared-session`,
`missing-on-behalf-of`, `cross-project-recall`, `kill-switch-late`, `unattended-ship-allowed`,
`template-accepts-secret`, `loop-cap-resets`, `transfer-strands`, `typed-text-approves`). `test/agent-pack.test.mjs`
runs one seeded fault per grading class and asserts that a code-decided item catches it; normal runs apply none.
The gold suite also includes host cases that must pass, must fail on wrong attribution/lifecycle and must block
without host state.

## Local canary

`packs/agent/pack.json` pins a bounded local canary: model `scripted/host-fixture`, budget `0` USD, 3 trials,
reliability `1-of-3` and `3-of-3`. `node bin/evals host --plugin agent --iteration canary --trials 3` records 33
deterministic trials with cost source `fixture`, harness/fixture provenance and reliability 1 (every case passes
on every trial); `test/agent-pack.test.mjs` asserts those values. A model-backed T3/T4 canary against the
integrated Metal/Identity stack is gated on that stack being deployed, and is not run by deterministic CI.

References: ADRs 0001 to 0010; Decisions 0057, 0065, 0066, 0067 and 0069; issues #59, #60 and #61; Metal #600.
No OSWorld comparability or model leaderboard claim is made.

## Ledger and comparability

The batch provenance carries the host scenario dimensions beside the existing axes: `model`, `host_build` (fixture
digest and trace schema), `services` (installed services) and `caps` (host limits and plan). `evals policy` refuses
two batches whose host dimensions differ or are unrecorded. Batches recorded before these dimensions existed have
nothing to compare them with, and both absent is not a difference.
