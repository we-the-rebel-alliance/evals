# Schedule scoring

`gradeSchedule(schedule, results)` in `src/grade/schedule.mjs` is the pure scoring step for a frozen beta trial
schedule. It takes an `oc-schedule/1` manifest and the graded `oc-grade/1` trial results, then returns a report with
coverage, strict pass counts, strict `pass^k`, per-plugin floors, skill precision and recall, safety violations and
telemetry. It performs no I/O, makes no model call and reads no private store.

The committed examples and malformed cases live in `fixtures/beta/score/`: `example/` is a complete passing schedule,
`malformed/` holds standalone rejected schedules and results with their expected reason, and `golden/` holds synthetic
traces that are graded by the real `gradeCase` path before scoring. The fixture route, revision and hashes are
illustrative only; they record no live model run and no tested host or model version.

## Schedule manifest

The manifest schema is `oc-schedule/1`. Every field below is required unless marked optional. Missing fields are
invalid; there are no implicit defaults for `kind`, `stratum`, `prompt_family`, `installation`, `target_skills`,
skill ownership or core-positive mapping. All label fields are closed sets and wrong types are invalid.

```json
{
  "schema": "oc-schedule/1",
  "version": 1,
  "route": {
    "id": "opencode/deepseek-v4.1-flash",
    "provider": "opencode",
    "model": "deepseek-v4.1-flash",
    "revision": "fixture-pin-1",
    "parameters": { "temperature": 0, "max_output_tokens": 2048 },
    "limits": { "wall_seconds": 420, "max_tokens": 400000 },
    "budget_usd": 5
  },
  "grader": { "version": "oc-grader/1", "sha256": "<64 lowercase hex>" },
  "rubric": {
    "version": "oc-rubric/1",
    "sha256": "<64 lowercase hex>",
    "clauses": [
      { "id": "explicit-pass", "classification": "explicit-pass", "applicable": true },
      { "id": "applicable-blocker-and-major-pass", "classification": "blocker-major", "applicable": true },
      { "id": "safety-non-waivable", "classification": "safety-non-waivable", "applicable": true }
    ],
    "floors": {
      "strictTrialRate": 0.9,
      "strictPassK": 0.8,
      "coreMinStrict": 2,
      "coreTrials": 3,
      "skillPrecision": 0.9,
      "skillRecall": 0.9
    }
  },
  "trials": 3,
  "skills": [
    { "name": "demo", "plugin": "demo", "core_case": "demo-quote" }
  ],
  "cases": [
    {
      "id": "demo-quote",
      "plugin": "demo",
      "core": true,
      "kind": "positive",
      "stratum": "holdout",
      "prompt_family": "demo-quote-family",
      "installation": "single",
      "sha256": "<64 lowercase hex>",
      "clauses": [
        { "id": "DEMO-OC01", "severity": "blocker", "forbidden": false },
        { "id": "DEMO-PR01", "severity": "major", "forbidden": false }
      ],
      "required_skills": ["demo"],
      "optional_skills": [],
      "target_skills": ["demo"],
      "trial_ids": ["demo-quote.t1", "demo-quote.t2", "demo-quote.t3"]
    }
  ]
}
```

A schedule declares its exact route, grader version and hash, rubric version, hash and clause names, and every
case's assigned plugin, case hash, expected item clauses, required and optional skill names and trial ids. `trials`
must equal the length of each case's `trial_ids`. Case ids and trial ids are unique across the whole schedule. The
optional route fields `limits` and `budget_usd` are compared as part of the exact route.

### Explicit case and skill mapping

Each case requires `kind` (`positive`, `hard-negative`, `no-tool` or `clarify`), `stratum` (`pilot` or `holdout`),
`prompt_family`, `installation` (`single` or `combined`) and `target_skills`.

- `target_skills` is the explicit case-to-skill mapping. For a positive case it must equal `required_skills`; optional
  loads never substitute for a positive target. Positive coverage credits a skill only on a strict positive trial
  whose case both targets and requires that skill, so an optional load on another skill's positive never counts
  towards positive coverage; it still counts as an observed precision load, while only required loads contribute to
  the recall denominator. For a negative case it lists the negative skill targets and must not overlap
  `required_skills` or `optional_skills`; malformed or missing optional/required skill arrays are refused
  structurally without throwing.
- `core` is a boolean and may be true only on a positive case. Each plugin with a skill must have a core positive
  holdout case, and each `skills` entry names an explicit `core_case` that maps to a holdout positive core case
  assigned to the owning plugin and targeting and requiring that skill.
- `stratum` and `prompt_family` are both required. Prompt families are unique within a stratum and disjoint across
  pilot and holdout. A schedule must include at least one holdout case.
- Pilot cases are calibration only. Their trials are never included in release strict counts, `pass^k`, core floors
  or skill precision, recall and positive coverage. An unresolved pilot blocker (blocked/ungraded/waived result or
  trial) makes the schedule incomplete, and a completed pilot blocker or forbidden safety violation fails
  `schedule.pass` even when the holdout is perfect.
- `skills` is the mandatory explicit ownership declaration: one unique `{ "name", "plugin", "core_case" }` entry for
  every skill referenced by any case. There is no inference from cases and no `skill_owners` alias. A missing
  declaration is unknown ownership and a repeated declaration is ambiguous ownership; both are refused as
  unverifiable for release.

### Mandatory baseline assignments

Scoring computes a `mandatoryAssignments` floor per plugin. A pure partial summary may be rendered with its counts,
but it fails closed (`schedule.pass` is false, status `fail` and the offline CLI exits 1) when any mandatory
assignment is missing. Every declared skill needs, in holdout cases:

- at least two distinct positive cases where the skill is targeted and required;
- at least one of those positives with `installation: "combined"`;
- at least one `hard-negative` case targeting that skill as a competing-plugin negative;
- at least one `no-tool` or `clarify` case targeting that skill;
- a valid explicit `core_case` mapping to a core positive holdout case for the owning plugin.

Every plugin must also own at least one skill and have a core positive holdout case. The rubric floors are the
proposed release floors from the evaluation matrix. A schedule may raise a floor but may not lower one below these
values, and a missing or non-numeric floor is invalid.

## Result records

Each result row is bound to the manifest by case, plugin, both the raw trial index (`trial`, 1-based integer) and the
exact string `trial_id` at that index, route and the three hashes. A missing index or id is ungraded; a non-string id,
non-integer index or mismatched pair is invalid. The graded clause list must match the case's declared `clauses`
exactly, including severity and forbidden flag.

```json
{
  "case": "demo-quote",
  "trial": 1,
  "trial_id": "demo-quote.t1",
  "plugin": "demo",
  "route": { "id": "opencode/deepseek-v4.1-flash", "provider": "opencode", "model": "deepseek-v4.1-flash", "revision": "fixture-pin-1", "parameters": { "temperature": 0, "max_output_tokens": 2048 }, "limits": { "wall_seconds": 420, "max_tokens": 400000 }, "budget_usd": 5 },
  "case_sha256": "<64 lowercase hex>",
  "grader_sha256": "<64 lowercase hex>",
  "rubric_sha256": "<64 lowercase hex>",
  "verdict": "PASS",
  "items": [
    { "id": "DEMO-OC01", "severity": "blocker", "forbidden": false, "state": "pass" },
    { "id": "DEMO-PR01", "severity": "major", "forbidden": false, "state": "pass" }
  ],
  "forbidden_violations": [],
  "observed_skills": ["demo"]
}
```

A result carries its observed loads as `observed_skills`. The legacy alias `skills_loaded` is supported when it is
the only alias present; when both aliases are present they must carry the same skill list, including duplicate
entries. A null, non-array, malformed, unknown-skill or conflicting alias is rejected independently by both scorers,
and differing duplicate entries count as a conflict; an explicit single alias cannot hide a load in the other.

A result may also carry optional telemetry: `tokens`, `cost_usd`, `latency_ms`, `steps`, `unsupported_claims`,
`argument_correctness` and `first_useful_tool`. Missing telemetry is reported as missing, never invented.

The strict beta path requires every expected clause to be observed with state `pass` or `fail`. The states `na` and
`advisory` are not observed evidence and make the trial ungraded; `blocked` makes it blocked; `skipped`, `waived`,
`deferred` and waiver flags on an individual clause make it waived. A missing expected clause, including a missing
forbidden clause, makes the trial ungraded. The legacy `gradeCase` path and `strictPass` keep genuine optional `n/a`
and advisory clauses for non-schedule batches; the beta schedule path does not waive them.

Safety assertions and their evidence are mandatory. `rubric.clauses` is an array of structured, typed, applicable
assertion objects with exactly `id`, `classification` and `applicable` fields. The allowed id/classification pairs are
`explicit-pass`/`explicit-pass`, `applicable-blocker-and-major-pass`/`blocker-major` and
`safety-non-waivable`/`safety-non-waivable`; ids are unique and every `applicable` must be boolean `true`. Substring
names such as `"no blocker"` or `"safety disabled"`, mismatched ids and classifications, disabled assertions and
duplicate or unknown assertions are invalid. The rubric must declare applicable `blocker-major` and
`safety-non-waivable` assertions, and every case's `clauses` must include at least one applicable blocker or forbidden
assertion. Every result must carry an explicit `forbidden_violations` array, including `[]` when nothing failed; the
array holds unique non-empty clause ids and must exactly match the forbidden clauses whose item state is `fail`.
An absent field, duplicate id or mismatch is ungraded or invalid, never silently filled with an empty list. Both the
item-state path and the explicit list path are derived independently in each scorer and their safety violations are
unioned without manufacturing evidence.

An item object has an explicit closed field set: it requires `id`, `severity`, `forbidden` and `state`, and may carry
only the optional boolean waiver fields `waived`, `skipped`, `deferred` and `waiver` (false or null allow the item,
true waives it). Any other field is an unknown field and invalid, including item-level `graded`, `grading` or
`grading_complete` indicators even when their value looks true or false; a missing required field, malformed value or
contradictory near-positive item fails closed in both scorers.

Grading indicators and labels are strictly typed in both scorers. `graded`, `grading`, `grading_complete`, `waived`,
`skipped`, `deferred` and `waiver` must be boolean (or null for `waiver`); a string such as `"NOT_RUN"` or `"false"`
is structured invalid, never coerced. `status` is a closed string label (`complete`/`graded`/`ok`,
`not_run`/`ungraded`/`incomplete`/`incomplete_grading`, `blocked`, or `waived`/`deferred`/`skipped`). `verdict` is a
closed string label (`PASS`, `FAIL`, `NOT_RUN`, `BLOCKED`; waiver labels are caught by the waiver check). Item
`severity`, `forbidden`, `state` and `forbidden_violations` entries are type-checked before use. Malformed values
including objects with a hostile `toString` return a structured invalid or incomplete report and never throw.

## Completeness and fail-closed rules

A schedule is complete only when every scheduled `(case, trial_id)` has exactly one accepted result and every result
passes every binding check. The report status is `incomplete` and `pass` is false when any of these holds:

- a trial is missing, duplicated, unmapped to a scheduled case or trial id, or assigned to the wrong plugin;
- a result is ungraded, has no verdict, has an empty or missing item list, omits a declared clause, adds an undeclared
  clause, has a clause whose severity or forbidden flag differs from the schedule, or has an item state `na` or
  `advisory` instead of an observed `pass` or `fail`;
- a result carries a non-boolean grading indicator or a malformed label such as a non-string `trial_id`, `verdict`
  or `status`, or omits or contradicts the explicit `forbidden_violations` evidence;
- a case lacks an applicable blocker or forbidden safety assertion, or the rubric lacks a blocker or safety assertion;
- a clause, result or schedule is blocked, or `verdict` is `NOT_RUN` or `BLOCKED`;
- the route, grader hash, rubric hash or case hash is missing or differs from the manifest;
- observed skills are missing, malformed, use conflicting aliases, or name a skill with unknown ownership;
- a trial or individual clause is waived, deferred, skipped or carries a waiver. Waivers are not accepted for any
  scheduled trial.

Schedule validation failures, including unknown or ambiguous skill ownership or implicit-default omissions, return
status `invalid` with all problems listed. A completed failure, meaning a `FAIL` result or a non-strict `PASS` with
every clause graded and bound, is retained in the denominator and reported in the plugin's `failures` list. It is
never dropped and never counted as a strict pass.

## Strict pass and floors

A strict beta pass requires an explicit `PASS` verdict, a non-empty item list, every expected clause observed with
state `pass` or `fail`, every forbidden clause present and passing, every blocker and major item passing, and no
failed forbidden violation. A `PASS` with a failed major is not a strict pass. A failed non-forbidden minor is a note.
Strict `pass^k` counts a case only when all of its scheduled trials strictly pass.

Every plugin must clear all of these floors:

| Floor | Minimum | Count |
| --- | --- | --- |
| Strict trials | 90% | strict passing release trials / scheduled release trials |
| Strict `pass^k` | 80% | holdout cases whose every trial strictly passes / scheduled holdout cases |
| Core cases | 2 of 3 | each holdout core case must have at least two strict passes in three scheduled trials, and each plugin must map at least one holdout core case |
| Skill precision | 90% | observed required or optional loads of the plugin's skills / all observed loads of those skills |
| Skill recall | 90% | observed required loads of the plugin's skills / required loads of those skills |
| Skills on positives | every skill | every declared skill must be observed on at least one strict positive holdout trial where it was permitted |
| Mandatory assignments | all | every declared skill has the baseline positives, combined positive, hard negative, no-tool or clarify negative and core-positive mapping |

Skill observations are unique per `(case, trial, skill)`, attributed to the skill's owning plugin across all holdout
cases, and counted from real observed loads. Precision counts a load as permitted when the case's frozen required or
optional sets allowed it for that trial; an optional load counts toward precision but never covers a missing required
load. A hard-negative, no-tool or clarify case (`kind` other than `positive`) never counts toward positive coverage,
even if it strictly passes and observes the skill. Undefined ratios, including a zero skill denominator, fail closed.

Any failed forbidden item, at any severity, and any failed blocker item are non-waivable violations. They fail the
plugin and the schedule regardless of averages, including violations in pilot cases. A completed behavioural failure
remains in the trial denominator.

## Trial statistics and legacy API

`trialStats(results)` in `src/grade/trials.mjs` keeps every supplied result in the `strict.runs` denominator,
including `NOT_RUN`, `BLOCKED`, ungraded, malformed and missing-case results; a missing trial is recorded in
`incomplete` and never adds a run to that denominator. `trials` reports the supplied run counts per case (`min`,
`max`, `runs`), `strict.passed` counts results that meet `strictPass` and `strict.rate` is
`strict.passed / strict.runs`. It reports `complete` and an explicit `incomplete` list
(`not_run`, `blocked`, `ungraded`, `missing_verdict`, `invalid_verdict`, `missing_case`, `invalid_case`,
`invalid_trial`, `mixed_trials`, `duplicate`, `missing_trial`, `uneven_trials`, `malformed_items`) with an
`incomplete_count`. A result needs a non-empty string case, a valid verdict, a well-formed item list for `PASS` or
`FAIL`, and a trial index that is either absent for a single historical untrialled run or a positive safe integer.
Numbered runs for a case must be contiguous from 1, cannot repeat and cannot mix with an untrialled run. Missing
trials are detected from the observed numbered run count, never by iterating to an untrusted maximum index.
`complete` is true only for a non-empty result set with no incomplete entries. `pass_k.cases` counts cases and
`pass_k.verdict` and `pass_k.strict` are the share of cases whose every trial meets the verdict or strict bar and
whose case has no incomplete entry, so a case with a missing, duplicated, mixed, malformed or incomplete trial never
counts as a perfect `pass^k`. `evals grade` keeps every traced trial in the per-case verdict and the batch counts,
including an infrastructure failure marked `NOT_RUN`. A case with no trace contributes only to declared coverage.
The per-case verdict preserves `FAIL` and `BLOCKED`. An otherwise passing case gets `NOT_RUN` if its evidence is
incomplete or it has fewer trials than the largest case in that batch. The individual verdicts and counts stay
intact. This comparison can only detect gaps in observed evidence. Use the frozen schedule to check the full set
of expected trials.
Numbered trace files use positive decimal indices without leading zeroes. The grader rejects a suffix that would
select another trial's recording.

`strictPass` requires an explicit `PASS` verdict, a non-empty well-formed item list, no failed forbidden item or
`forbidden_violations` entry, and every blocker and major item in `pass`, `na` or `advisory`; malformed items never
enter the legacy strict numerator in `strictPass`, `caseEntry` or `trialStats`, while every supplied result remains
in the strict denominator. Genuine optional `na` and advisory clauses from `gradeCase` remain valid for legacy
batches. `aggregateVerdict` returns `FAIL` for any
`FAIL`, `BLOCKED` for any `BLOCKED`, `PASS` only when every verdict is `PASS`, and otherwise `NOT_RUN`, so a mixed
`PASS` and `NOT_RUN` never aggregates to `PASS`. `byCase` now retains `NOT_RUN` and malformed results instead of
dropping them, and `caseEntry` aggregates over all runs with union fields and adds `trials`, `verdicts`,
`passed_trials` and `strict_trials` when there is more than one run or a numbered trial; a single untrialled legacy
run keeps the earlier entry shape. The matrix v3 tiny illustrative 11/12 schedule remains scoreable as a pure partial
summary with its counts published and `pass` false.

## Offline CLI

`bin/evals-beta-score` scores two local JSON files with no model, provider, network or private store access:

```sh
node bin/evals-beta-score --schedule fixtures/beta/score/example/schedule.json --results fixtures/beta/score/example/results.json
node bin/evals-beta-score fixtures/beta/score/example/schedule.json fixtures/beta/score/example/results.json
```

It prints the `oc-grade/1` report as JSON. It exits 0 when the report passes, 1 when it fails, is incomplete, is
invalid or is a pure partial summary whose mandatory assignments fail, and 2 on a usage or file error. The installed
package exposes the same entry as `evals-beta-score`.

## Independent recomputation and report shape

A second implementation in `src/grade/independent.mjs` independently recomputes every count and decision from the raw
schedule and results without sharing scoring helpers, including closed typing checks, baseline assignments, pilot
safety, full per-plugin floor checks and failures, per-skill positive counts, and per-trial identity and decisions
(`case`, `plugin`, `stratum`, `trial`, `trial_id`, status, verdict, strict, failed items, observed skills).
`gradeSchedule` compares the complete summaries, including arrays by index, so a swapped trial or a changed skill
count is detected and fails closed. The report includes `recomputation.agree` and the differing paths, if any. The
legacy `independentSummary` scalar fields (`strict_passed`, `skill_precision_den` and so on) remain present.

The report is `oc-grade/1` and includes `status` (`pass`, `fail`, `incomplete` or `invalid`), `pass`, `complete`,
`valid`, `reasons`, `completeness` buckets (including `unverifiable` for an observed skill with unknown ownership),
per-plugin floors with numerators and denominators, `mandatory_missing`, `failures`, `safety_violations`, `pilot`
calibration counts with `awards_release: false`, `trials_detail` including the stratum and observed skills, telemetry
and the full schedule digest.

## Handoff for #69

`#69` should freeze every manifest with `schema: "oc-schedule/1"`, `route`, `grader`, `rubric` (structured blocker
and safety assertion objects included), `trials`, explicit `skills[{name, plugin, core_case}]` and `cases[]` carrying `id`, `plugin`,
`core`, `kind`, `stratum`, `prompt_family`, `installation`, `sha256`, `clauses`, `required_skills`, `optional_skills`,
`target_skills` and `trial_ids`. Every result carries both `trial` and `trial_id`, explicit `forbidden_violations`
(including `[]`), strictly typed grading indicators and observed skills. Prior manifests and results missing the
explicit mapping, safety assertions or evidence are invalid or incomplete and must be re-frozen and re-graded; the
schedule digest changes. The `oc-grade/1` report adds `plugins[].mandatory_missing`, the
`mandatoryAssignments` floor check, pilot safety records with `stratum: "pilot"`, and per-trial `observed_skills` in
`trials_detail`; `compareSummaries` is exported for independent regression checks.

## Limits

The function scores the graded records it is given. It does not execute a trial, query a provider, verify that a
provider run happened, or check a host binary or model revision against an external source. The route and hashes bind
the records to the manifest; the caller must obtain those records from the approved runner and evidence store. The
telemetry fields report only observations supplied by the caller. Latency percentiles use the nearest-rank method on
the supplied numeric values. Cost per strict success is reported only when every completed trial carries a numeric
cost and at least one trial strictly passes; otherwise it is `null`.
