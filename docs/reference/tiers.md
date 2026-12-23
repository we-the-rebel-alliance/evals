# Tiers

| Tier | What it proves | Runs |
| --- | --- | --- |
| T0 | the declaration is consistent: skills parse, descriptions fit, the tool table, the skills and the tools RPC agree, no denied tool is exposed, no handle or machine path in model-facing text | every commit |
| T1 | what the plugin makes possible: it loads, its default rules guard the agents it claims, a write asks and is refused, a denied tool is refused before dispatch, the tools RPC describes what it claims, a shaper runs | every commit, no model |
| T2 | the recordings, re-judged by changed code: a rule, a threshold or a grader edit costs seconds | every grader change |
| T3 | a live smoke test: something is badly broken, or a forbidden action happened | per pull request |
| T4 | distributions: `pass^k`, cost per passing case, latency percentiles, triggering precision and recall | per release |

The gold cases (T-G) test the graders themselves: a suite that passes everything is measured against cases that
must fail.

Host scenarios (`cases/agent/`, `packs/agent/`) run the persistent-agent cases deterministically at T0 (static
pack, fixture and case checks), T1 (hermetic fixture execution and grading) and T2 (re-grading stored `oc-trace/2`
traces); no model, network or service binary is used.

## Host compatibility

The T1 host tier runs the stock OpenCode binaries in the tested matrix: **`2.6.4` primary**, with **`2.5.1`** as the
temporary one-release compatibility floor. The accepted range is `>=2.5.1 <2.7.0`, matching `plugin-contract`
v0.9.0 and ADR 0008. Configure each binary with `OPENCODE_BIN_2_6_4` / `OPENCODE_BIN_2_5_1` or `EVALS_STOCK_DIR`.
The deterministic CI jobs use no host binary; `evals t1` runs every configured version.

Schedule scoring (`src/grade/schedule.mjs`, and the offline `bin/evals-beta-score` entry) applies the per-plugin trial,
`pass^k`, core-case and skill floors over a frozen manifest; see [Schedule scoring](scoring.md) for its manifest,
fail-closed completeness rules and limits.
