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
