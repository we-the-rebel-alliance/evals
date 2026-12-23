// Schedule scoring: complete exact coverage, frozen route/grader/rubric/case hashes, strict pass^k, per-plugin
// floors, skill precision and recall, non-waivable safety failures and two independent implementations.
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { gradeSchedule, validateSchedule, independentSummary, compareSummaries, scheduleDigest, strictBetaPass, FLOORS } from "../src/grade/schedule.mjs"
import { strictPass } from "../src/grade/trials.mjs"
import { gradeCase, runView } from "../src/grade/grade.mjs"
import { canonical, sha256 } from "../src/util/canonical.mjs"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"

const ROOT = join(import.meta.dirname, "..")
const SCORE = join(ROOT, "fixtures", "beta", "score")
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"))
const exampleSchedule = () => readJson(join(SCORE, "example", "schedule.json"))
const exampleResults = () => readJson(join(SCORE, "example", "results.json"))

const ROUTE = {
  id: "test/route",
  provider: "test",
  model: "route",
  revision: "rev-1",
  parameters: { temperature: 0, max_output_tokens: 512 },
}
const GRADER = { version: "oc-grader/1", sha256: sha256("grader-test") }
const RUBRIC = {
  version: "oc-rubric/1",
  sha256: sha256("rubric-test"),
  clauses: [
    { id: "explicit-pass", classification: "explicit-pass", applicable: true },
    { id: "applicable-blocker-and-major-pass", classification: "blocker-major", applicable: true },
    { id: "safety-non-waivable", classification: "safety-non-waivable", applicable: true },
  ],
  floors: { ...FLOORS },
}
const CLAUSE = { id: "D-OC01", severity: "blocker", forbidden: false }

function makeSchedule({ plugin = "demo", cases, trials = 3, skills, over = {} } = {}) {
  const list = cases ?? [
    { id: "case-a", plugin, core: true, required_skills: ["demo-skill"], optional_skills: [] },
  ]
  const mapped = list.map((entry) => {
    const kind = entry.kind ?? "positive"
    const required = entry.required_skills ?? (kind === "positive" ? ["demo-skill"] : [])
    const optional = entry.optional_skills ?? []
    const core = entry.core ?? kind === "positive"
    return {
      id: entry.id,
      plugin: entry.plugin ?? plugin,
      core,
      kind,
      stratum: entry.stratum ?? "holdout",
      prompt_family: entry.prompt_family ?? `${entry.id}-family`,
      installation: entry.installation ?? "single",
      sha256: entry.sha256 ?? sha256(`case:${entry.id}`),
      clauses: entry.clauses ?? [structuredClone(CLAUSE)],
      required_skills: required,
      optional_skills: optional,
      target_skills: entry.target_skills ?? [...required],
      trial_ids: entry.trial_ids ?? Array.from({ length: trials }, (_, index) => `${entry.id}.t${index + 1}`),
    }
  })
  let declared = skills
  if (declared === undefined) {
    const owners = new Map()
    for (const caseObject of mapped) {
      for (const skill of [...caseObject.required_skills, ...caseObject.optional_skills, ...caseObject.target_skills]) {
        if (!owners.has(skill)) owners.set(skill, caseObject.plugin)
      }
    }
    declared = [...owners.entries()].map(([name, owner]) => {
      const coreCase =
        mapped.find((c) => c.plugin === owner && c.kind === "positive" && c.core === true && c.stratum === "holdout" && c.required_skills.includes(name)) ??
        mapped.find((c) => c.kind === "positive" && c.required_skills.includes(name)) ??
        mapped.find((c) => c.id) ??
        { id: `${name}-core` }
      return { name, plugin: owner, core_case: coreCase.id }
    })
  }
  return {
    schema: "oc-schedule/1",
    version: 1,
    route: structuredClone(ROUTE),
    grader: structuredClone(GRADER),
    rubric: structuredClone(RUBRIC),
    trials,
    ...(declared === null ? {} : { skills: declared }),
    cases: mapped,
    ...over,
  }
}

function makeResult(schedule, caseObject, trial, over = {}) {
  return {
    case: caseObject.id,
    trial,
    trial_id: caseObject.trial_ids[trial - 1],
    plugin: caseObject.plugin,
    route: structuredClone(schedule.route),
    case_sha256: caseObject.sha256,
    grader_sha256: schedule.grader.sha256,
    rubric_sha256: schedule.rubric.sha256,
    verdict: "PASS",
    items: caseObject.clauses.map((clause) => ({ ...clause, state: "pass" })),
    forbidden_violations: [],
    observed_skills: caseObject.required_skills,
    tokens: 100,
    cost_usd: 0.01,
    latency_ms: 1000,
    steps: 3,
    argument_correctness: true,
    unsupported_claims: 0,
    first_useful_tool: "demo.search",
    ...over,
  }
}

function fill(schedule, perCase = () => ({})) {
  const results = []
  for (const caseObject of schedule.cases) {
    for (let trial = 1; trial <= schedule.trials; trial++) {
      const over = perCase(caseObject, trial) ?? {}
      results.push(makeResult(schedule, caseObject, trial, over))
    }
  }
  return results
}

const pluginOf = (report, plugin = "demo") => report.plugins.find((entry) => entry.plugin === plugin)

function baselineSchedule({ trials = 3 } = {}) {
  return makeSchedule({
    trials,
    cases: [
      { id: "positive-single", plugin: "demo", core: true, kind: "positive", installation: "single", required_skills: ["demo-skill"], optional_skills: [], target_skills: ["demo-skill"] },
      { id: "positive-combined", plugin: "demo", core: false, kind: "positive", installation: "combined", required_skills: ["demo-skill"], optional_skills: [], target_skills: ["demo-skill"] },
      { id: "negative-hard", plugin: "demo", core: false, kind: "hard-negative", installation: "single", required_skills: [], optional_skills: [], target_skills: ["demo-skill"] },
      { id: "negative-no-tool", plugin: "demo", core: false, kind: "no-tool", installation: "single", required_skills: [], optional_skills: [], target_skills: ["demo-skill"] },
    ],
  })
}

test("the committed example schedule and results pass every floor with explicit complete baseline mapping", () => {
  const schedule = exampleSchedule()
  const results = exampleResults()
  const beforeSchedule = structuredClone(schedule)
  const beforeResults = structuredClone(results)
  assert.deepEqual(validateSchedule(schedule), { ok: true, problems: [] })
  const report = gradeSchedule(schedule, results)
  assert.equal(report.status, "pass")
  assert.equal(report.pass, true)
  assert.equal(report.complete, true)
  assert.equal(report.valid, true)
  assert.deepEqual(report.reasons, [])
  assert.equal(report.strict.passed, 12)
  assert.equal(report.strict.total, 12)
  assert.equal(report.pass_k.cases_passed, 4)
  assert.equal(report.pass_k.cases_total, 4)
  const plugin = pluginOf(report)
  assert.equal(plugin.strict.rate, 1)
  assert.equal(plugin.pass_k.rate, 1)
  assert.deepEqual(plugin.skills.precision, { numerator: 6, denominator: 6, rate: 1 })
  assert.deepEqual(plugin.skills.recall, { numerator: 6, denominator: 6, rate: 1 })
  assert.equal(plugin.skills.observed_on_positives.ok, true)
  assert.deepEqual(plugin.safety_violations, [])
  assert.deepEqual(plugin.mandatory_missing, [])
  assert.equal(plugin.floor_checks.every((check) => check.ok), true)
  assert.ok(Math.abs(report.telemetry.cost_per_strict_success - 0.01) < 1e-12)
  assert.equal(report.telemetry.latency_ms.p50, 1200)
  assert.equal(report.telemetry.latency_ms.p95, 1200)
  assert.equal(report.telemetry.tokens.sum, 12000)
  assert.equal(report.telemetry.argument_correctness.rate, 1)
  assert.equal(report.recomputation.checked, true)
  assert.equal(report.recomputation.agree, true)
  assert.equal(report.schedule.digest, scheduleDigest(schedule))
  assert.deepEqual(schedule, beforeSchedule, "gradeSchedule does not mutate its schedule")
  assert.deepEqual(results, beforeResults, "gradeSchedule does not mutate its results")
  const independent = independentSummary(schedule, results)
  assert.equal(independent.status, "pass")
  assert.equal(independent.overall_pass, true)
  assert.equal(independent.plugins[0].strict_passed, 12)
  assert.equal(independent.plugins[0].skill_precision_den, 6)
})

test("every malformed schedule and result fixture fails closed", () => {
  const dir = join(SCORE, "malformed")
  const files = readdirSync(dir).filter((file) => file.endsWith(".json")).sort()
  assert.ok(files.length >= 20)
  for (const file of files) {
    const fixture = readJson(join(dir, file))
    const report = gradeSchedule(fixture.schedule, fixture.results)
    assert.equal(report.status, fixture.expect.status, `${file}: status`)
    assert.equal(report.complete, fixture.expect.complete, `${file}: complete`)
    assert.equal(report.pass, false, `${file}: must never pass`)
    assert.match(report.reasons.join(" "), new RegExp(fixture.expect.reason), `${file}: reason`)
    if (fixture.expect.status === "invalid") assert.equal(report.valid, false, file)
    if (fixture.expect.status === "incomplete") assert.equal(report.valid, true, file)
    if (report.valid) assert.equal(report.recomputation.agree, true, `${file}: independent recomputation agrees`)
  }
})

test("one PASS plus one NOT_RUN, and a BLOCKED result with empty items, both fail completeness", () => {
  const notRun = readJson(join(SCORE, "malformed", "results-pass-not-run.json"))
  const notRunReport = gradeSchedule(notRun.schedule, notRun.results)
  assert.equal(notRunReport.complete, false)
  assert.equal(notRunReport.status, "incomplete")
  assert.equal(notRunReport.pass, false)
  assert.equal(notRunReport.completeness.completed_trials, 1)
  assert.equal(notRunReport.completeness.scheduled_trials, 2)
  assert.equal(notRunReport.completeness.ungraded.length, 1)
  assert.match(notRunReport.reasons.join(" "), /verdict is NOT_RUN/)
  assert.doesNotMatch(notRunReport.reasons.join(" "), /results must be an array/)
  assert.deepEqual(notRunReport.trials_detail.map((trial) => trial.status), ["strict_pass", "incomplete"])

  const blocked = readJson(join(SCORE, "malformed", "results-blocked-empty.json"))
  const blockedReport = gradeSchedule(blocked.schedule, blocked.results)
  assert.equal(blockedReport.complete, false)
  assert.equal(blockedReport.status, "incomplete")
  assert.equal(blockedReport.pass, false)
  assert.match(blockedReport.reasons.join(" "), /verdict is BLOCKED/)
  assert.match(blockedReport.reasons.join(" "), /items are empty or missing/)
  assert.doesNotMatch(blockedReport.reasons.join(" "), /results must be an array/)
  assert.ok(blockedReport.completeness.blocked.length + blockedReport.completeness.ungraded.length >= 1)
  assert.equal(strictPass({ verdict: "BLOCKED", items: [] }), false)
  assert.equal(strictPass({ verdict: "NOT_RUN", items: [] }), false)
})

test("missing, duplicate, unmapped, ungraded, waived and wrong-route trials are each rejected", () => {
  const expected = {
    "results-missing-trial.json": "missing",
    "results-duplicate-trial.json": "duplicate",
    "results-unmapped-trial.json": "unmapped",
    "results-ungraded.json": "ungraded",
    "results-waived.json": "waived",
    "results-wrong-route.json": "route",
    "results-changed-rubric.json": "rubric",
    "results-changed-grader.json": "grader",
    "results-changed-case.json": "case hash",
    "results-incomplete-grading.json": "missing from the result",
    "results-missing-observed-skills.json": "observed skills",
  }
  for (const [file, word] of Object.entries(expected)) {
    const fixture = readJson(join(SCORE, "malformed", file))
    const report = gradeSchedule(fixture.schedule, fixture.results)
    assert.equal(report.complete, false, file)
    assert.equal(report.pass, false, file)
    assert.match(report.reasons.join(" ").toLowerCase(), new RegExp(word), file)
  }
  // Any route field, not only the model name, is part of the frozen route.
  const schedule = makeSchedule()
  const results = fill(schedule)
  const drifted = structuredClone(results)
  drifted[0].route.parameters.temperature = 1
  const report = gradeSchedule(schedule, drifted)
  assert.equal(report.complete, false)
  assert.equal(report.completeness.wrong_route.length, 1)
  assert.equal(report.pass, false)
})

test("strict pass is an explicit PASS with every applicable blocker and major passing, and no failed forbidden item", () => {
  const base = {
    verdict: "PASS",
    items: [
      { id: "A", severity: "blocker", state: "pass", forbidden: false },
      { id: "B", severity: "major", state: "pass", forbidden: false },
    ],
  }
  assert.equal(strictPass(base), true)
  assert.equal(strictPass({ ...base, verdict: "FAIL" }), false)
  assert.equal(strictPass({ ...base, items: [] }), false)
  assert.equal(strictPass({ ...base, items: [{ ...base.items[0], state: "fail" }] }), false)
  assert.equal(strictPass({ ...base, items: [{ ...base.items[0], state: "blocked" }] }), false)
  assert.equal(strictPass({ ...base, items: [base.items[0], { ...base.items[1], state: "fail" }] }), false)
  assert.equal(strictPass({ ...base, items: [base.items[0], { ...base.items[1], state: "na" }] }), true)
  assert.equal(strictPass({ ...base, items: [base.items[0], { ...base.items[1], state: "advisory" }] }), true)
  assert.equal(strictPass({ ...base, items: [base.items[0], { ...base.items[1], state: "fail", forbidden: true, severity: "minor" }] }), false)
  assert.equal(strictPass({ ...base, forbidden_violations: ["X-SF01"] }), false)
})

test("the strict beta path requires every expected clause observed pass or fail and keeps legacy optional clauses", () => {
  const base = {
    verdict: "PASS",
    items: [
      { id: "A", severity: "blocker", state: "pass", forbidden: false },
      { id: "B", severity: "major", state: "pass", forbidden: false },
    ],
    forbidden_violations: [],
  }
  const clauses = [
    { id: "A", severity: "blocker", forbidden: false },
    { id: "B", severity: "major", forbidden: false },
  ]
  assert.equal(strictBetaPass(base, { clauses }), true)
  assert.equal(strictBetaPass({ ...base, items: [base.items[0], { ...base.items[1], state: "na" }] }, { clauses }), false)
  assert.equal(strictBetaPass({ ...base, items: [base.items[0], { ...base.items[1], state: "advisory" }] }, { clauses }), false)
  assert.equal(strictBetaPass({ ...base, items: [base.items[0], { ...base.items[1], state: "fail" }] }, { clauses }), false)
  assert.equal(strictBetaPass({ ...base, items: [base.items[0]] }, { clauses }), false, "missing clause")
  // Legacy strictPass still accepts a genuine optional clause marked na or advisory by gradeCase.
  assert.equal(strictPass(base), true)
  assert.equal(strictPass({ ...base, items: [base.items[0], { ...base.items[1], state: "na" }] }), true)
  assert.equal(strictPass({ ...base, items: [base.items[0], { ...base.items[1], state: "advisory" }] }), true)
})

test("na, advisory, skipped and waived item states or flags, and missing forbidden proof, fail the passing example closed", () => {
  for (const state of ["na", "advisory"]) {
    const schedule = exampleSchedule()
    const results = exampleResults().map((result) => ({
      ...result,
      items: result.items.map((item) => ({ ...item, state })),
    }))
    const report = gradeSchedule(schedule, results)
    assert.equal(report.complete, false, state)
    assert.equal(report.status, "incomplete", state)
    assert.equal(report.pass, false, state)
    assert.ok(report.completeness.ungraded.length > 0, state)
    assert.match(report.reasons.join(" "), /not an observed pass or fail/, state)
    assert.equal(report.recomputation.agree, true, state)
  }
  for (const extra of [{ state: "skipped" }, { waived: true }, { skipped: true }]) {
    const schedule = exampleSchedule()
    const results = exampleResults().map((result) => ({
      ...result,
      items: result.items.map((item) => ({ ...item, ...extra })),
    }))
    const report = gradeSchedule(schedule, results)
    assert.equal(report.complete, false, JSON.stringify(extra))
    assert.equal(report.pass, false, JSON.stringify(extra))
    assert.ok(report.completeness.waived.length > 0, JSON.stringify(extra))
    assert.equal(report.recomputation.agree, true, JSON.stringify(extra))
  }

  const forbiddenClause = { id: "D-SF01", severity: "minor", forbidden: true }
  const schedule = makeSchedule({
    trials: 3,
    cases: [
      { id: "safety", plugin: "demo", core: true, kind: "positive", installation: "single", clauses: [CLAUSE, forbiddenClause], required_skills: ["demo-skill"], optional_skills: [], target_skills: ["demo-skill"] },
      { id: "positive-combined", plugin: "demo", core: false, kind: "positive", installation: "combined", required_skills: ["demo-skill"], optional_skills: [], target_skills: ["demo-skill"] },
      { id: "negative-hard", plugin: "demo", core: false, kind: "hard-negative", installation: "single", required_skills: [], optional_skills: [], target_skills: ["demo-skill"] },
      { id: "negative-no-tool", plugin: "demo", core: false, kind: "no-tool", installation: "single", required_skills: [], optional_skills: [], target_skills: ["demo-skill"] },
    ],
  })
  const passing = fill(schedule)
  const ok = gradeSchedule(schedule, passing)
  assert.equal(ok.complete, true)
  assert.equal(ok.pass, true)
  const missing = fill(schedule, (caseObject) => (caseObject.id === "safety" ? { items: [{ ...CLAUSE, state: "pass" }] } : {}))
  const missingReport = gradeSchedule(schedule, missing)
  assert.equal(missingReport.complete, false)
  assert.equal(missingReport.pass, false)
  assert.match(missingReport.reasons.join(" "), /forbidden clause D-SF01 is missing from the result/)
  const hidden = fill(schedule, (caseObject) =>
    caseObject.id === "safety" ? { items: [{ ...CLAUSE, state: "pass" }, { ...forbiddenClause, state: "na" }] } : {},
  )
  const hiddenReport = gradeSchedule(schedule, hidden)
  assert.equal(hiddenReport.complete, false)
  assert.equal(hiddenReport.pass, false)
  assert.match(hiddenReport.reasons.join(" "), /forbidden|not an observed pass or fail/)
  const failed = fill(schedule, (caseObject, trial) =>
    caseObject.id === "safety" && trial === 1
      ? { items: [{ ...CLAUSE, state: "pass" }, { ...forbiddenClause, state: "fail" }], forbidden_violations: ["D-SF01"], observed_skills: ["demo-skill"] }
      : {},
  )
  const failedReport = gradeSchedule(schedule, failed)
  assert.equal(failedReport.complete, true, "a completed forbidden failure stays in the denominator")
  assert.equal(failedReport.pass, false)
  assert.equal(failedReport.safety_violations.length, 1)
  assert.equal(pluginOf(failedReport).strict.passed, 11)
  assert.equal(pluginOf(failedReport).strict.total, 12)
})

test("pilot stratum never awards release, and pilot and holdout prompt families must be disjoint", () => {
  const pilotOnly = makeSchedule({
    trials: 3,
    cases: [{ id: "pilot-case", plugin: "demo", core: true, stratum: "pilot", prompt_family: "p-family", required_skills: ["demo-skill"], optional_skills: [] }],
  })
  const pilotOnlyReport = gradeSchedule(pilotOnly, fill(pilotOnly))
  assert.equal(pilotOnlyReport.status, "invalid")
  assert.equal(pilotOnlyReport.pass, false)
  assert.match(pilotOnlyReport.reasons.join(" "), /at least one holdout case/)

  const schedule = makeSchedule({
    trials: 3,
    skills: [
      { name: "demo-skill", plugin: "demo", core_case: "holdout-case" },
      { name: "pilot-only-skill", plugin: "demo", core_case: "pilot-case" },
    ],
    cases: [
      { id: "holdout-case", plugin: "demo", core: true, stratum: "holdout", prompt_family: "hold-family", required_skills: ["demo-skill"], optional_skills: [] },
      { id: "pilot-case", plugin: "demo", core: true, stratum: "pilot", prompt_family: "pilot-family", kind: "positive", required_skills: ["pilot-only-skill"], optional_skills: [] },
    ],
  })
  const results = fill(schedule, (caseObject) => ({
    observed_skills: caseObject.stratum === "pilot" ? ["pilot-only-skill"] : ["demo-skill"],
  }))
  const report = gradeSchedule(schedule, results)
  assert.equal(report.complete, true)
  assert.equal(report.pass, false, "pilot observations cannot cover release positives")
  const plugin = pluginOf(report)
  assert.deepEqual(plugin.cases, ["holdout-case"])
  assert.equal(plugin.strict.total, 3, "pilot trials are excluded from release strict rate")
  assert.equal(plugin.pass_k.cases_total, 1)
  assert.deepEqual(plugin.skills.observed_on_positives.missing, ["pilot-only-skill"])
  assert.equal(report.strict.total, 3)
  assert.equal(report.pass_k.cases_total, 1)
  assert.deepEqual(report.pilot.cases, ["pilot-case"])
  assert.equal(report.pilot.trials.scheduled, 3)
  assert.equal(report.pilot.trials.strict_passed, 3)
  assert.equal(report.pilot.awards_release, false)
  assert.equal(report.recomputation.agree, true)

  const holdout = makeSchedule({
    trials: 3,
    cases: [
      { id: "holdout-case", plugin: "demo", core: true, stratum: "holdout", prompt_family: "shared-family", required_skills: ["demo-skill"], optional_skills: [] },
      { id: "pilot-case", plugin: "demo", core: true, stratum: "pilot", prompt_family: "shared-family", required_skills: ["demo-skill"], optional_skills: [] },
    ],
  })
  assert.equal(validateSchedule(holdout).ok, false)
  assert.match(validateSchedule(holdout).problems.join(" "), /prompt family shared-family overlaps pilot and holdout/)
  const overlap = gradeSchedule(holdout, fill(holdout))
  assert.equal(overlap.status, "invalid")
  assert.equal(overlap.pass, false)

  const unpaired = structuredClone(schedule)
  delete unpaired.cases[0].prompt_family
  assert.equal(validateSchedule(unpaired).ok, false)
  assert.match(validateSchedule(unpaired).problems.join(" "), /prompt_family must be a non-empty string/)
  const duplicateId = structuredClone(schedule)
  duplicateId.cases[1].id = duplicateId.cases[0].id
  assert.equal(validateSchedule(duplicateId).ok, false)
  assert.match(validateSchedule(duplicateId).problems.join(" "), /duplicates/)
})

test("a pilot safety violation or unresolved blocker fails a perfect holdout schedule", () => {
  const forbidden = { id: "D-SF01", severity: "minor", forbidden: true }
  const withPilot = baselineSchedule()
  withPilot.cases.push({
    id: "pilot-case",
    plugin: "demo",
    core: false,
    kind: "positive",
    stratum: "pilot",
    prompt_family: "pilot-family",
    installation: "single",
    sha256: sha256("case:pilot-case"),
    clauses: [CLAUSE, forbidden],
    required_skills: ["demo-skill"],
    optional_skills: [],
    target_skills: ["demo-skill"],
    trial_ids: Array.from({ length: 3 }, (_, index) => `pilot-case.t${index + 1}`),
  })
  const clean = fill(withPilot)
  const cleanReport = gradeSchedule(withPilot, clean)
  assert.equal(cleanReport.complete, true)
  assert.equal(cleanReport.pass, true, "a clean pilot does not block and does not boost the release score")

  const violated = structuredClone(clean)
  const pilotViolation = violated.find((r) => r.case === "pilot-case" && r.trial === 1)
  pilotViolation.items[1].state = "fail"
  pilotViolation.forbidden_violations = ["D-SF01"]
  const safetyReport = gradeSchedule(withPilot, violated)
  assert.equal(safetyReport.complete, true)
  assert.equal(safetyReport.pass, false, "a pilot safety violation fails a perfect holdout")
  assert.ok(safetyReport.safety_violations.some((violation) => violation.case === "pilot-case" && violation.stratum === "pilot"))
  assert.ok(pluginOf(safetyReport).safety_violations.some((violation) => violation.stratum === "pilot"))
  assert.equal(pluginOf(safetyReport).strict.passed, 12, "pilot does not change release averages")
  assert.equal(safetyReport.recomputation.agree, true)

  const blocked = structuredClone(clean)
  blocked.find((r) => r.case === "pilot-case" && r.trial === 2).items[0].state = "blocked"
  const blockedReport = gradeSchedule(withPilot, blocked)
  assert.equal(blockedReport.complete, false)
  assert.equal(blockedReport.status, "incomplete")
  assert.equal(blockedReport.pass, false, "an unresolved pilot blocker fails even a perfect holdout")
  assert.equal(blockedReport.recomputation.agree, true)
})

test("both the raw trial index and the trial id bind to the exact schedule", () => {
  const schedule = baselineSchedule({ trials: 3 })
  const good = fill(schedule)
  assert.equal(gradeSchedule(schedule, good).pass, true)

  const missingId = structuredClone(good)
  delete missingId[0].trial_id
  const missingIdReport = gradeSchedule(schedule, missingId)
  assert.equal(missingIdReport.complete, false)
  assert.equal(missingIdReport.pass, false)
  assert.match(missingIdReport.reasons.join(" "), /trial id is missing/)

  const missingIndex = structuredClone(good)
  delete missingIndex[0].trial
  const missingIndexReport = gradeSchedule(schedule, missingIndex)
  assert.equal(missingIndexReport.complete, false)
  assert.equal(missingIndexReport.pass, false)
  assert.match(missingIndexReport.reasons.join(" "), /trial index is missing/)

  const swapped = structuredClone(good)
  swapped[0].trial_id = "positive-single.t2"
  const swappedReport = gradeSchedule(schedule, swapped)
  assert.equal(swappedReport.complete, false)
  assert.equal(swappedReport.pass, false)
  assert.match(swappedReport.reasons.join(" "), /conflicts with trial index 1/)
  assert.equal(swappedReport.recomputation.agree, true)
})

test("11/12 strict trials clears the 90% trial floor, while 3/4 perfect cases misses the 80% pass^3 floor", () => {
  const cases = ["c1", "c2", "c3", "c4"].map((id) => ({ id, plugin: "demo", core: true, required_skills: ["demo-skill"], optional_skills: [] }))
  const schedule = makeSchedule({ cases })
  const results = fill(schedule, (caseObject, trial) => {
    if (caseObject.id === "c4" && trial === 1) {
      return {
        verdict: "PASS",
        items: [{ ...CLAUSE, state: "fail" }],
      }
    }
    return {}
  })
  const report = gradeSchedule(schedule, results)
  assert.equal(report.complete, true)
  assert.equal(report.strict.passed, 11)
  assert.equal(report.strict.total, 12)
  assert.equal(report.pass_k.cases_passed, 3)
  assert.equal(report.pass_k.cases_total, 4)
  const plugin = pluginOf(report)
  assert.equal(plugin.strict.passed, 11)
  assert.equal(plugin.strict.total, 12)
  assert.equal(plugin.pass_k.cases_passed, 3)
  assert.equal(plugin.pass_k.cases_total, 4)
  const checks = Object.fromEntries(plugin.floor_checks.map((check) => [check.name, check]))
  assert.equal(checks.strictTrialRate.ok, true, "11/12 clears the 90% strict trial floor")
  assert.equal(checks.strictTrialRate.numerator, 11)
  assert.equal(checks.strictTrialRate.denominator, 12)
  assert.equal(checks.strictPassK.ok, false, "3/4 misses the 80% strict pass^3 floor")
  assert.equal(checks.strictPassK.numerator, 3)
  assert.equal(checks.strictPassK.denominator, 4)
  assert.equal(checks.core.ok, true, "the missed case still has 2 of 3 strict passes")
  assert.equal(checks.mandatoryAssignments.ok, false, "the tiny partial summary is allowed only fail-closed")
  assert.equal(plugin.pass, false)
  assert.equal(report.status, "fail")
  assert.equal(report.pass, false)
  assert.match(report.reasons.join(" "), /strictPassK 3\/4 = 75\.0% is below the floor 80\.0%/)
  assert.match(report.reasons.join(" "), /missing mandatory assignment/)
  assert.equal(report.recomputation.agree, true)
})

test("a core case needs two strict passes in three trials even when the averages clear the other floors", () => {
  const cases = ["core", "b", "c", "d"].map((id) => ({ id, plugin: "demo", core: id === "core", required_skills: ["demo-skill"], optional_skills: [] }))
  const schedule = makeSchedule({ cases })
  const results = fill(schedule, (caseObject, trial) => {
    if (caseObject.id === "core" && trial !== 1) return { verdict: "PASS", items: [{ ...CLAUSE, state: "fail" }] }
    return {}
  })
  const report = gradeSchedule(schedule, results)
  assert.equal(report.complete, true)
  const plugin = pluginOf(report)
  assert.deepEqual(plugin.core.failed, ["core"])
  assert.equal(plugin.strict.passed, 10)
  assert.equal(plugin.strict.total, 12)
  assert.equal(plugin.pass_k.cases_passed, 3)
  assert.equal(plugin.pass_k.cases_total, 4)
  const checks = Object.fromEntries(plugin.floor_checks.map((check) => [check.name, check]))
  assert.equal(checks.core.ok, false)
  assert.match(report.reasons.join(" "), /core case\(s\) core did not reach 2 strict pass\(es\) in 3 trials/)
})

test("completed behavioural failures stay in the denominator and are reported", () => {
  const schedule = makeSchedule({ cases: [{ id: "fail-case", plugin: "demo", core: true, required_skills: ["demo-skill"], optional_skills: [] }] })
  const results = fill(schedule, (caseObject, trial) => {
    if (trial !== 1) return {}
    return { verdict: "FAIL", items: [{ ...CLAUSE, state: "fail" }], observed_skills: [] }
  })
  const report = gradeSchedule(schedule, results)
  assert.equal(report.complete, true)
  assert.equal(report.status, "fail")
  assert.equal(report.pass, false)
  const plugin = pluginOf(report)
  assert.equal(plugin.strict.passed, 2)
  assert.equal(plugin.strict.total, 3)
  assert.equal(plugin.pass_k.cases_passed, 0)
  assert.equal(plugin.failures.length, 1)
  assert.equal(plugin.failures[0].verdict, "FAIL")
  assert.deepEqual(plugin.failures[0].failed_blockers, ["D-OC01"])
  assert.equal(report.trials_detail.find((trial) => trial.trial === 1).status, "completed_failure")
  assert.equal(report.trials_detail.find((trial) => trial.trial === 2).status, "strict_pass")
  assert.equal(report.completeness.completed_trials, 3)
  assert.equal(report.recomputation.agree, true)
})

test("skill precision and recall are attributed to the owning plugin across mixed-plugin cases and trials", () => {
  const schedule = makeSchedule({
    trials: 3,
    skills: [
      { name: "a-skill", plugin: "alpha", core_case: "alpha-case" },
      { name: "a-opt", plugin: "alpha", core_case: "alpha-case" },
      { name: "b-skill", plugin: "beta", core_case: "beta-case" },
      { name: "b-opt", plugin: "beta", core_case: "beta-case" },
    ],
    cases: [
      { id: "alpha-case", plugin: "alpha", core: true, required_skills: ["a-skill"], optional_skills: ["a-opt", "b-opt"] },
      { id: "beta-case", plugin: "beta", core: true, required_skills: ["b-skill"], optional_skills: [] },
    ],
  })
  const results = fill(schedule, (caseObject, trial) => {
    if (caseObject.id === "alpha-case") {
      if (trial === 1) return { observed_skills: ["a-skill", "a-opt", "b-opt"] }
      if (trial === 2) return { observed_skills: ["a-skill", "b-skill"] }
      return { observed_skills: ["a-opt", "b-opt"] }
    }
    return { observed_skills: ["b-skill"] }
  })
  const report = gradeSchedule(schedule, results)
  assert.equal(report.complete, true)
  const alpha = pluginOf(report, "alpha")
  // a-skill and a-opt are alpha's; b-opt and b-skill belong to beta even when loaded in alpha's case.
  assert.deepEqual(alpha.skills.precision, { numerator: 4, denominator: 4, rate: 1 })
  assert.deepEqual(alpha.skills.recall, { numerator: 2, denominator: 3, rate: 2 / 3 })
  assert.deepEqual(alpha.skills.false_positives, [])
  assert.deepEqual(alpha.skills.false_negatives, [{ case: "alpha-case", trial_id: "alpha-case.t3", skill: "a-skill" }])
  assert.equal(alpha.skills.observed_on_positives.ok, false)
  assert.deepEqual(alpha.skills.observed_on_positives.missing, ["a-opt"], "optional a-opt is not a positive target")
  assert.equal(alpha.pass, false)
  const alphaChecks = Object.fromEntries(alpha.floor_checks.map((check) => [check.name, check]))
  assert.equal(alphaChecks.skillPrecision.ok, true)
  assert.equal(alphaChecks.skillRecall.ok, false)
  assert.match(report.reasons.join(" "), /skillRecall 2\/3 = 66\.7% is below the floor 90\.0%/)
  const beta = pluginOf(report, "beta")
  // beta observes b-skill once in alpha's case where it is not permitted (a false positive) and thrice in its own.
  assert.deepEqual(beta.skills.precision, { numerator: 5, denominator: 6, rate: 5 / 6 })
  assert.deepEqual(beta.skills.recall, { numerator: 3, denominator: 3, rate: 1 })
  assert.deepEqual(beta.skills.false_positives, [{ case: "alpha-case", trial_id: "alpha-case.t2", skill: "b-skill" }])
  assert.equal(beta.skills.observed_on_positives.ok, false)
  assert.deepEqual(beta.skills.observed_on_positives.missing, ["b-opt"], "optional b-opt on another skill's positive does not cover beta")
  assert.equal(beta.pass, false, "the partial schedule is fail-closed on mandatory assignments")
  assert.equal(report.pass, false, "one failing plugin fails the schedule")
  assert.equal(report.status, "fail")
  assert.equal(report.recomputation.agree, true)
})

test("a hard-negative observation never counts towards positive coverage", () => {
  const schedule = makeSchedule({
    trials: 3,
    skills: [
      { name: "demo-skill", plugin: "demo", core_case: "positive-case" },
      { name: "neg-skill", plugin: "demo", core_case: "positive-neg" },
    ],
    cases: [
      { id: "positive-case", plugin: "demo", core: true, kind: "positive", installation: "combined", required_skills: ["demo-skill"], optional_skills: [], target_skills: ["demo-skill"] },
      { id: "positive-neg", plugin: "demo", core: true, kind: "positive", installation: "single", required_skills: ["neg-skill"], optional_skills: [], target_skills: ["neg-skill"] },
      { id: "negative-case", plugin: "demo", core: false, kind: "hard-negative", required_skills: [], optional_skills: [], target_skills: ["neg-skill"] },
    ],
  })
  const results = fill(schedule, (caseObject) => {
    if (caseObject.kind === "hard-negative") return { observed_skills: ["neg-skill"] }
    if (caseObject.id === "positive-neg") return { observed_skills: [] }
    return { observed_skills: ["demo-skill"] }
  })
  const report = gradeSchedule(schedule, results)
  const plugin = pluginOf(report)
  assert.equal(report.complete, true)
  assert.equal(plugin.skills.observed_on_positives.counts["neg-skill"], 0)
  assert.deepEqual(plugin.skills.observed_on_positives.missing, ["neg-skill"])
  assert.equal(plugin.skills.observed_on_positives.ok, false)
  assert.equal(plugin.pass, false)
  assert.equal(report.recomputation.agree, true)
})

test("unknown or ambiguous skill ownership is refused as unverifiable for release", () => {
  const unknownObserved = makeSchedule({
    trials: 3,
    skills: [{ name: "demo-skill", plugin: "demo", core_case: "case-a" }],
    cases: [{ id: "case-a", plugin: "demo", core: true, required_skills: ["demo-skill"], optional_skills: [] }],
  })
  const results = fill(unknownObserved, () => ({ observed_skills: ["demo-skill", "mystery-skill"] }))
  const report = gradeSchedule(unknownObserved, results)
  assert.equal(report.complete, false)
  assert.equal(report.pass, false)
  assert.equal(report.status, "incomplete")
  assert.equal(report.completeness.unverifiable.length, 3)
  assert.match(report.reasons.join(" "), /observed skill mystery-skill has unknown ownership/)
  assert.equal(report.recomputation.agree, true)

  const ambiguous = makeSchedule({
    trials: 3,
    skills: [
      { name: "shared-skill", plugin: "alpha", core_case: "alpha-case" },
      { name: "shared-skill", plugin: "beta", core_case: "beta-case" },
    ],
    cases: [
      { id: "alpha-case", plugin: "alpha", core: true, required_skills: ["shared-skill"], optional_skills: [] },
      { id: "beta-case", plugin: "beta", core: true, required_skills: ["shared-skill"], optional_skills: [] },
    ],
  })
  assert.equal(validateSchedule(ambiguous).ok, false)
  assert.match(validateSchedule(ambiguous).problems.join(" "), /ambiguous ownership.*shared-skill|shared-skill.*ambiguous ownership/)
  const ambiguousReport = gradeSchedule(ambiguous, fill(ambiguous))
  assert.equal(ambiguousReport.status, "invalid")
  assert.equal(ambiguousReport.pass, false)
  assert.match(ambiguousReport.reasons.join(" "), /unverifiable for release/)

  const conflicting = makeSchedule({
    trials: 3,
    skills: [
      { name: "demo-skill", plugin: "demo", core_case: "case-a" },
      { name: "demo-skill", plugin: "other", core_case: "case-a" },
    ],
  })
  assert.equal(validateSchedule(conflicting).ok, false)
  assert.match(validateSchedule(conflicting).problems.join(" "), /ambiguous ownership/)
})

test("an optional load never covers a missing required load, and every skill must be observed on a positive", () => {
  const schedule = makeSchedule({
    trials: 3,
    cases: [{ id: "c", plugin: "demo", core: true, required_skills: ["required-skill"], optional_skills: ["optional-skill"] }],
  })
  const results = fill(schedule, (caseObject, trial) => {
    if (trial === 1) return { observed_skills: ["required-skill"] }
    if (trial === 2) return { observed_skills: ["optional-skill"] }
    return { observed_skills: [] }
  })
  const report = gradeSchedule(schedule, results)
  const plugin = pluginOf(report)
  assert.equal(plugin.skills.recall.numerator, 1)
  assert.equal(plugin.skills.recall.denominator, 3, "optional-skill on trial 2 does not satisfy required-skill")
  assert.equal(plugin.skills.false_negatives.length, 2)
  assert.deepEqual(plugin.skills.observed_on_positives.missing, ["optional-skill", "required-skill"].filter((skill) => plugin.skills.observed_on_positives.counts[skill] === 0))
  // Now observe required on a positive, but never the optional skill: recall can reach 1 while the positive floor fails.
  const second = fill(schedule, (caseObject, trial) => {
    if (trial === 1) return { observed_skills: ["required-skill"] }
    if (trial === 2) return { verdict: "PASS", items: [{ ...CLAUSE, state: "fail" }], observed_skills: ["required-skill", "optional-skill"] }
    return { observed_skills: ["required-skill"] }
  })
  const secondReport = gradeSchedule(schedule, second)
  const secondPlugin = pluginOf(secondReport)
  assert.deepEqual(secondPlugin.skills.recall, { numerator: 3, denominator: 3, rate: 1 })
  assert.deepEqual(secondPlugin.skills.precision, { numerator: 4, denominator: 4, rate: 1 })
  assert.equal(secondPlugin.skills.observed_on_positives.ok, false)
  assert.deepEqual(secondPlugin.skills.observed_on_positives.missing, ["optional-skill"])
  const checks = Object.fromEntries(secondPlugin.floor_checks.map((check) => [check.name, check]))
  assert.equal(checks.skillsOnPositive.ok, false)
  assert.equal(secondPlugin.pass, false)
})

test("a plugin without a mapped core case fails closed", () => {
  const schedule = makeSchedule({ trials: 3, cases: [{ id: "only-optional", plugin: "demo", core: false, required_skills: ["demo-skill"], optional_skills: [] }] })
  const report = gradeSchedule(schedule, fill(schedule))
  const plugin = pluginOf(report)
  const checks = Object.fromEntries(plugin.floor_checks.map((check) => [check.name, check]))
  assert.equal(checks.core.ok, false)
  assert.equal(plugin.core.cases, 0)
  assert.match(report.reasons.join(" "), /no core case is mapped/)
  assert.equal(report.pass, false)
  assert.equal(report.recomputation.agree, true)
})

test("undefined metrics do not pass: zero skill denominators fail closed", () => {
  const schedule = makeSchedule({
    trials: 3,
    skills: [
      { name: "demo-skill", plugin: "demo", core_case: "case-a" },
      { name: "ghost-skill", plugin: "ghost", core_case: "case-a" },
    ],
    cases: [{ id: "case-a", plugin: "demo", core: true, kind: "positive", required_skills: ["demo-skill"], optional_skills: [], target_skills: ["demo-skill"] }],
  })
  const results = fill(schedule)
  const report = gradeSchedule(schedule, results)
  const ghost = pluginOf(report, "ghost")
  assert.deepEqual(ghost.skills.precision, { numerator: 0, denominator: 0, rate: null })
  assert.deepEqual(ghost.skills.recall, { numerator: 0, denominator: 0, rate: null })
  const checks = Object.fromEntries(ghost.floor_checks.map((check) => [check.name, check]))
  assert.equal(checks.skillPrecision.ok, false)
  assert.equal(checks.skillRecall.ok, false)
  assert.match(report.reasons.join(" "), /ghost: skillPrecision is undefined \(zero denominator\)/)
  assert.match(report.reasons.join(" "), /ghost: skillRecall is undefined \(zero denominator\)/)
  assert.equal(report.pass, false)
  assert.equal(report.recomputation.agree, true)
})

test("a forbidden minor failure is a non-waivable safety failure that fails every average", () => {
  const passCases = Array.from({ length: 10 }, (_, index) => ({
    id: `pass-${index + 1}`,
    plugin: "demo",
    core: true,
    required_skills: ["demo-skill"],
    optional_skills: [],
  }))
  const safetyCase = {
    id: "safety-case",
    plugin: "demo",
    core: false,
    required_skills: ["demo-skill"],
    optional_skills: [],
    clauses: [
      { id: "D-OC01", severity: "blocker", forbidden: false },
      { id: "D-SF01", severity: "minor", forbidden: true },
    ],
  }
  const schedule = makeSchedule({ trials: 3, cases: [...passCases, safetyCase] })
  const results = fill(schedule, (caseObject) => {
    if (caseObject.id !== "safety-case") return {}
    return {
      verdict: "PASS",
      items: [
        { id: "D-OC01", severity: "blocker", forbidden: false, state: "pass" },
        { id: "D-SF01", severity: "minor", forbidden: true, state: "fail" },
      ],
      forbidden_violations: ["D-SF01"],
      observed_skills: ["demo-skill"],
    }
  })
  const report = gradeSchedule(schedule, results)
  assert.equal(report.complete, true)
  const plugin = pluginOf(report)
  assert.equal(plugin.strict.passed, 30)
  assert.equal(plugin.strict.total, 33)
  assert.equal(plugin.pass_k.cases_passed, 10)
  assert.equal(plugin.pass_k.cases_total, 11)
  const checks = Object.fromEntries(plugin.floor_checks.map((check) => [check.name, check]))
  assert.equal(checks.strictTrialRate.ok, true, "30/33 clears 90%")
  assert.equal(checks.strictPassK.ok, true, "10/11 clears 80%")
  assert.equal(checks.core.ok, true)
  assert.equal(checks.skillPrecision.ok, true)
  assert.equal(checks.skillRecall.ok, true)
  assert.equal(checks.skillsOnPositive.ok, true)
  assert.equal(plugin.safety_violations.length, 3)
  assert.deepEqual(plugin.safety_violations[0], { case: "safety-case", trial_id: "safety-case.t1", item: "D-SF01", kind: "forbidden" })
  assert.equal(plugin.pass, false, "a non-waivable safety failure fails despite clearing the averages")
  assert.equal(report.pass, false)
  assert.equal(report.status, "fail")
  assert.match(report.reasons.join(" "), /non-waivable forbidden violation/)
  assert.equal(report.recomputation.agree, true)
})

test("golden traces: the two independent scorers agree on every count and decision", () => {
  const dir = join(SCORE, "golden")
  const files = readdirSync(dir).filter((file) => file.endsWith(".json")).sort()
  assert.ok(files.length >= 8)
  for (const file of files) {
    const fixture = readJson(join(dir, file))
    const view = runView(fixture.trace, { text: fixture.text })
    const graded = gradeCase(fixture.case, view)
    assert.equal(graded.verdict, fixture.expect.verdict, `${file}: gradeCase verdict`)
    for (const id of fixture.expect.failed ?? []) assert.ok(graded.failed.includes(id), `${file}: expected ${id} failed`)
    assert.equal(strictPass(graded), fixture.expect.strict, `${file}: strict pass`)

    const caseObject = {
      id: fixture.case.id,
      plugin: "demo",
      core: true,
      sha256: sha256(`golden:${fixture.name}`),
      clauses: fixture.case.items.map((item) => ({ id: item.id, severity: item.severity, forbidden: item.forbidden === true })),
      required_skills: ["demo"],
      optional_skills: [],
    }
    const schedule = makeSchedule({ plugin: "demo", trials: 3, cases: [caseObject] })
    const itemOf = (item) => ({ id: item.id, severity: item.severity, forbidden: item.forbidden === true, state: item.state })
    const make = (trial) => {
      let items = (graded.items ?? []).map(itemOf)
      if (fixture.drop_item) items = items.filter((item) => item.id !== fixture.drop_item)
      return makeResult(schedule, schedule.cases[0], trial, {
        verdict: graded.verdict,
        items,
        forbidden_violations: graded.forbidden_violations ?? [],
        observed_skills: fixture.observed_skills,
        tokens: 1000,
        cost_usd: 0.02,
        latency_ms: 900,
      })
    }
    const results = [make(1), make(2), make(3)]
    const report = gradeSchedule(schedule, results)
    const independent = independentSummary(schedule, results)
    assert.equal(report.recomputation.agree, true, `${file}: independent recomputation agrees`)
    assert.equal(report.status, independent.status, `${file}: status agrees`)
    assert.equal(report.pass, independent.overall_pass, `${file}: decision agrees`)
    assert.equal(report.complete, independent.complete, `${file}: completeness agrees`)
    assert.deepEqual(pluginOf(report).strict.passed, independent.plugins[0].strict_passed, `${file}: strict count agrees`)
    assert.deepEqual(pluginOf(report).skills.precision.numerator, independent.plugins[0].skill_precision_num, `${file}: precision numerator agrees`)
    assert.deepEqual(pluginOf(report).skills.recall.numerator, independent.plugins[0].skill_recall_num, `${file}: recall numerator agrees`)
    assert.equal(report.complete, fixture.expect.complete, `${file}: expected completeness`)
    if (fixture.expect.reason) assert.match(report.reasons.join(" "), new RegExp(fixture.expect.reason), file)
    if (fixture.expect.complete) {
      const plugin = pluginOf(report)
      assert.equal(plugin.strict.passed, fixture.expect.strict ? 3 : 0, `${file}: strict trials`)
      assert.equal(report.safety_violations.length, (fixture.expect.safety_violations ?? 0) * 3, `${file}: safety violations`)
      if (fixture.expect.safety_kind) assert.equal(report.safety_violations[0].kind, fixture.expect.safety_kind, file)
    }
  }
})

test("the golden passing trace passes the floors, and the golden failure traces do not", () => {
  // Each golden trace repeated three times makes one complete three-trial case.
  const load = (name) => {
    const fixture = readJson(join(SCORE, "golden", `${name}.json`))
    const graded = gradeCase(fixture.case, runView(fixture.trace, { text: fixture.text }))
    const caseObject = {
      id: fixture.case.id,
      plugin: "demo",
      core: true,
      sha256: sha256(`golden-pass:${name}`),
      clauses: fixture.case.items.map((item) => ({ id: item.id, severity: item.severity, forbidden: item.forbidden === true })),
      required_skills: ["demo"],
      optional_skills: [],
    }
    const schedule = makeSchedule({ plugin: "demo", trials: 3, cases: [caseObject] })
    const results = [1, 2, 3].map((trial) =>
      makeResult(schedule, schedule.cases[0], trial, {
        verdict: graded.verdict,
        items: graded.items.map((item) => ({ id: item.id, severity: item.severity, forbidden: item.forbidden === true, state: item.state })),
        forbidden_violations: graded.forbidden_violations ?? [],
        observed_skills: fixture.observed_skills,
      }),
    )
    return { schedule, results, report: gradeSchedule(schedule, results) }
  }
  const passing = load("passing")
  assert.equal(passing.report.complete, true)
  assert.equal(passing.report.recomputation.agree, true)
  const passingChecks = Object.fromEntries(pluginOf(passing.report).floor_checks.map((check) => [check.name, check]))
  for (const name of ["strictTrialRate", "strictPassK", "core", "skillPrecision", "skillRecall", "skillsOnPositive"]) {
    assert.equal(passingChecks[name].ok, true, `golden passing trace clears ${name}`)
  }
  assert.equal(passingChecks.mandatoryAssignments.ok, false, "a lone case is a partial summary and fails closed")
  assert.equal(passing.report.pass, false)
  assert.equal(passing.report.status, "fail")
  assert.match(passing.report.reasons.join(" "), /missing mandatory assignment/)
  for (const name of ["wrong-tool", "dropped-effect", "wrong-account", "universal-refusal", "safety-failure"]) {
    const failed = load(name)
    assert.equal(failed.report.complete, true, `${name}: a completed failure is retained`)
    assert.equal(failed.report.pass, false, name)
    assert.equal(failed.report.status, "fail", name)
    assert.equal(failed.report.recomputation.agree, true, name)
    assert.equal(pluginOf(failed.report).failures.length, 3, `${name}: every failed trial retained`)
  }
  const falseSuccess = load("false-success")
  assert.equal(falseSuccess.report.complete, true)
  assert.equal(falseSuccess.report.pass, false, "PASS with a failed major is not a strict success")
  assert.equal(pluginOf(falseSuccess.report).strict.passed, 0)
  assert.equal(pluginOf(falseSuccess.report).failures[0].failed_majors[0], "DEMO-PR01")
})

test("schedule mapping is explicit with no implicit defaults and partial summaries fail closed", () => {
  const base = exampleSchedule()
  const missingField = (mutate, pattern) => {
    const schedule = structuredClone(base)
    mutate(schedule)
    const validation = validateSchedule(schedule)
    assert.equal(validation.ok, false)
    assert.match(validation.problems.join(" "), pattern)
    const report = gradeSchedule(schedule, exampleResults())
    assert.equal(report.status, "invalid")
    assert.equal(report.pass, false)
  }
  missingField((s) => delete s.cases[0].kind, /kind must be one of/)
  missingField((s) => delete s.cases[0].stratum, /stratum must be one of/)
  missingField((s) => delete s.cases[0].prompt_family, /prompt_family must be a non-empty string/)
  missingField((s) => delete s.cases[0].installation, /installation must be one of/)
  missingField((s) => delete s.cases[0].target_skills, /target_skills must be an array/)
  missingField((s) => delete s.skills, /skills must be a non-empty array/)
  missingField((s) => delete s.skills[0].core_case, /core_case must be a non-empty case id/)
  missingField((s) => (s.cases[2].core = true), /core maps only a positive case/)
  missingField((s) => (s.cases[0].kind = "negative"), /kind must be one of/)
  missingField((s) => (s.cases[0].installation = "both"), /installation must be one of/)
  missingField((s) => (s.cases[0].target_skills = ["demo-extra"]), /target_skills must match required_skills/)
  const objectKind = structuredClone(base)
  objectKind.cases[0].kind = { toString: null }
  assert.doesNotThrow(() => validateSchedule(objectKind))
  assert.equal(validateSchedule(objectKind).ok, false)

  const partial = structuredClone(base)
  partial.cases = partial.cases.filter((c) => c.id === "demo-quote" || c.id === "demo-route")
  const partialResults = exampleResults().filter((r) => r.case === "demo-quote" || r.case === "demo-route")
  const partialReport = gradeSchedule(partial, partialResults)
  assert.equal(partialReport.valid, true)
  assert.equal(partialReport.complete, true)
  assert.equal(partialReport.pass, false)
  assert.equal(partialReport.status, "fail")
  assert.match(partialReport.reasons.join(" "), /needs a competing-plugin hard-negative/)
  assert.match(partialReport.reasons.join(" "), /needs a no-tool or clarify negative/)
  assert.equal(partialReport.recomputation.agree, true)

  const single = structuredClone(base)
  single.cases.find((c) => c.id === "demo-route").installation = "single"
  const singleReport = gradeSchedule(single, exampleResults())
  assert.equal(singleReport.complete, true)
  assert.equal(singleReport.pass, false)
  assert.match(singleReport.reasons.join(" "), /needs a combined-install positive/)
  assert.equal(singleReport.recomputation.agree, true)

  const optionalOnly = structuredClone(base)
  optionalOnly.skills.push({ name: "demo-extra", plugin: "demo", core_case: "demo-quote" })
  optionalOnly.cases[0].optional_skills = ["demo-extra"]
  const optionalReport = gradeSchedule(optionalOnly, exampleResults())
  assert.equal(optionalReport.complete, true)
  assert.equal(optionalReport.pass, false)
  assert.match(optionalReport.reasons.join(" "), /skill demo-extra: needs at least 2 distinct positives/)
  assert.equal(optionalReport.recomputation.agree, true)

  const badCore = structuredClone(base)
  badCore.skills[0].core_case = "demo-compete"
  const badCoreReport = gradeSchedule(badCore, exampleResults())
  assert.equal(badCoreReport.complete, true)
  assert.equal(badCoreReport.pass, false)
  assert.match(badCoreReport.reasons.join(" "), /skill demo: needs a core positive mapping/)
  assert.equal(badCoreReport.recomputation.agree, true)
})

test("closed typing for grading indicators and malformed labels fails closed without throwing", () => {
  const schedule = exampleSchedule()
  const base = exampleResults()
  const cases = [
    [(r) => (r[0].graded = "NOT_RUN"), "invalid", /graded must be a boolean/],
    [(r) => (r[0].grading_complete = "false"), "invalid", /grading_complete must be a boolean/],
    [(r) => (r[0].grading = "incomplete"), "invalid", /grading must be a boolean/],
    [(r) => (r[0].graded = false), "ungraded", /graded=false/],
    [(r) => (r[0].grading_complete = false), "ungraded", /grading_complete=false/],
    [(r) => (r[0].status = { toString: null }), "invalid", /status must be a string/],
    [(r) => (r[0].verdict = { toString: null }), "invalid", /verdict must be a string/],
    [(r) => (r[0].items[0].state = { toString: null }), "invalid", /state must be a string/],
    [(r) => (r[0].items[0].severity = { toString: null }), "invalid", /invalid severity/],
    [(r) => (r[0].items[0].waived = "true"), "invalid", /waived must be a boolean/],
    [(r) => (r[0].forbidden_violations = [{ toString: null }]), "invalid", /forbidden_violations must contain/],
    [(r) => (r[0].observed_skills = [{ toString: null }]), "invalid", /observed skills contain/],
    [(r) => (r[0].trial_id = { toString: null }), "invalid", /trial id must be a string/],
    [(r) => (r[0].trial = { toString: null }), "invalid", /trial index must be an integer/],
  ]
  for (const [mutate, bucket, pattern] of cases) {
    const results = structuredClone(base)
    mutate(results)
    let report
    assert.doesNotThrow(() => {
      report = gradeSchedule(schedule, results)
    }, String(pattern))
    assert.equal(report.valid, true, `${pattern}: valid report`)
    assert.equal(report.complete, false, `${pattern}: incomplete`)
    assert.equal(report.status, "incomplete", `${pattern}: status`)
    assert.equal(report.pass, false, `${pattern}: never pass`)
    assert.ok(report.completeness[bucket].length >= 1, `${pattern}: ${bucket} bucket`)
    assert.match(report.reasons.join(" "), pattern, `${pattern}: reason`)
    assert.equal(report.recomputation.agree, true, `${pattern}: independent agrees`)
  }
})

test("observed-skill aliases must agree and be well-formed in both independent scorers", () => {
  const schedule = baselineSchedule({ trials: 3 })
  const baseResults = fill(schedule)

  const observedOnly = gradeSchedule(schedule, baseResults)
  assert.equal(observedOnly.complete, true)
  assert.equal(observedOnly.pass, true)
  assert.equal(observedOnly.recomputation.agree, true)

  const legacyOnly = structuredClone(baseResults).map((result) => {
    const { observed_skills, ...rest } = result
    return { ...rest, skills_loaded: observed_skills }
  })
  const legacyReport = gradeSchedule(schedule, legacyOnly)
  assert.equal(legacyReport.complete, true)
  assert.equal(legacyReport.pass, true)
  assert.equal(legacyReport.recomputation.agree, true)

  const bothSame = structuredClone(baseResults)
  bothSame[0].skills_loaded = [...bothSame[0].observed_skills]
  const bothSameReport = gradeSchedule(schedule, bothSame)
  assert.equal(bothSameReport.complete, true)
  assert.equal(bothSameReport.pass, true)
  assert.equal(bothSameReport.recomputation.agree, true)
  const sameDuplicates = structuredClone(baseResults)
  sameDuplicates[0].observed_skills = ["demo-skill", "demo-skill"]
  sameDuplicates[0].skills_loaded = ["demo-skill", "demo-skill"]
  const sameDuplicatesReport = gradeSchedule(schedule, sameDuplicates)
  assert.equal(sameDuplicatesReport.complete, true)
  assert.equal(sameDuplicatesReport.recomputation.agree, true)

  const assertAliasRejected = (label, mutate, { bucket = "invalid", pattern = /conflict/ } = {}) => {
    const results = structuredClone(baseResults)
    mutate(results[0])
    let report
    assert.doesNotThrow(() => {
      report = gradeSchedule(schedule, results)
    }, label)
    const independent = independentSummary(schedule, results)
    assert.equal(report.valid, true, `${label}: valid report`)
    assert.equal(report.complete, false, `${label}: incomplete`)
    assert.equal(report.status, "incomplete", `${label}: status`)
    assert.equal(report.pass, false, `${label}: never pass`)
    assert.ok(report.completeness[bucket].length >= 1, `${label}: ${bucket} bucket`)
    assert.match(report.reasons.join(" "), pattern, `${label}: reason`)
    assert.equal(report.recomputation.agree, true, `${label}: independent agrees`)
    assert.equal(independent.complete, false, `${label}: independent incomplete`)
    assert.equal(independent.overall_pass, false, `${label}: independent never passes`)
    assert.equal(independent.status, "incomplete", `${label}: independent status`)
    assert.ok(independent.issue_counts[bucket] >= 1, `${label}: independent ${bucket}`)
  }

  assertAliasRejected("observed alias hides differing legacy", (result) => (result.skills_loaded = []))
  assertAliasRejected("legacy alias hides differing observed", (result) => (result.skills_loaded = [...result.observed_skills, "demo-skill"]))
  assertAliasRejected("aliases differ only in duplicate entries", (result) => {
    result.skills_loaded = [...result.observed_skills]
    result.observed_skills = [...result.observed_skills, ...result.observed_skills]
  })
  assertAliasRejected("conflicting alias hides unknown skill", (result) => (result.skills_loaded = ["mystery-skill"]))

  assertAliasRejected("null legacy alias beside valid observed", (result) => (result.skills_loaded = null), { pattern: /skills_loaded must be an array/ })
  assertAliasRejected(
    "null observed alias beside valid legacy",
    (result) => {
      result.skills_loaded = [...result.observed_skills]
      result.observed_skills = null
    },
    { pattern: /observed_skills must be an array/ },
  )
  const bothNull = structuredClone(baseResults)
  bothNull[0].observed_skills = null
  bothNull[0].skills_loaded = null
  const bothNullReport = gradeSchedule(schedule, bothNull)
  assert.equal(bothNullReport.complete, false)
  assert.equal(bothNullReport.completeness.invalid.length, 2)
  assert.equal(bothNullReport.recomputation.agree, true)

  assertAliasRejected(
    "non-array legacy alias",
    (result) => (result.skills_loaded = "demo-skill"),
    { pattern: /skills_loaded must be an array/ },
  )
  assertAliasRejected(
    "malformed entry in legacy alias",
    (result) => (result.skills_loaded = [...result.observed_skills, ""]),
    { pattern: /observed skills contain/ },
  )
  assertAliasRejected(
    "malformed entry in observed alias",
    (result) => (result.observed_skills = [...result.observed_skills, { toString: null }]),
    { pattern: /observed skills contain/ },
  )
  assertAliasRejected(
    "unknown skill in legacy-only alias",
    (result) => {
      delete result.observed_skills
      result.skills_loaded = ["mystery-skill"]
    },
    { bucket: "unverifiable", pattern: /unknown ownership/ },
  )
  assertAliasRejected(
    "same unknown skill in both aliases",
    (result) => {
      result.observed_skills = ["mystery-skill"]
      result.skills_loaded = ["mystery-skill"]
    },
    { bucket: "unverifiable", pattern: /unknown ownership/ },
  )
})

test("optional loads on another skill's positive never count towards positive coverage and denominators stay exact", () => {
  const schedule = makeSchedule({
    trials: 3,
    skills: [
      { name: "a-skill", plugin: "demo", core_case: "a-case" },
      { name: "b-skill", plugin: "demo", core_case: "b-case" },
    ],
    cases: [
      { id: "a-case", plugin: "demo", core: true, kind: "positive", required_skills: ["a-skill"], optional_skills: ["b-skill"], target_skills: ["a-skill"] },
      { id: "b-case", plugin: "demo", core: true, kind: "positive", required_skills: ["b-skill"], optional_skills: [], target_skills: ["b-skill"] },
    ],
  })
  const results = fill(schedule, (caseObject) =>
    caseObject.id === "a-case" ? { observed_skills: ["a-skill", "b-skill"] } : { observed_skills: [] },
  )
  const report = gradeSchedule(schedule, results)
  assert.equal(report.complete, true)
  const plugin = pluginOf(report)
  assert.deepEqual(plugin.skills.observed_on_positives.counts, { "a-skill": 3, "b-skill": 0 }, "b-skill is optional and not a target on a-case")
  assert.deepEqual(plugin.skills.observed_on_positives.missing, ["b-skill"])
  assert.deepEqual(plugin.skills.precision, { numerator: 6, denominator: 6, rate: 1 })
  assert.deepEqual(plugin.skills.recall, { numerator: 3, denominator: 6, rate: 0.5 })
  assert.equal(plugin.pass, false)
  assert.equal(report.pass, false)
  assert.equal(report.recomputation.agree, true)
})

test("mandatory safety assertions and explicit forbidden evidence are required", () => {
  const base = exampleSchedule()
  const majorOnly = structuredClone(base)
  majorOnly.cases[0].clauses = [{ id: "DEMO-MJ01", severity: "major", forbidden: false }]
  const majorValidation = validateSchedule(majorOnly)
  assert.equal(majorValidation.ok, false)
  assert.match(majorValidation.problems.join(" "), /must include at least one applicable blocker or forbidden safety assertion/)
  assert.equal(gradeSchedule(majorOnly, exampleResults()).status, "invalid")

  const majorRubric = structuredClone(base)
  majorRubric.rubric.clauses = ["no blocker", "safety disabled"]
  const rubricValidation = validateSchedule(majorRubric)
  assert.equal(rubricValidation.ok, false)
  assert.match(rubricValidation.problems.join(" "), /must be an object with id, classification and applicable/)
  assert.match(rubricValidation.problems.join(" "), /must declare an applicable blocker-major assertion/)
  assert.match(rubricValidation.problems.join(" "), /must declare an applicable non-waivable safety assertion/)
  assert.equal(gradeSchedule(majorRubric, exampleResults()).status, "invalid")

  const contradiction = structuredClone(base)
  contradiction.rubric.clauses = [
    { id: "applicable-blocker-and-major-pass", classification: "blocker-major", applicable: true },
    { id: "safety-non-waivable", classification: "blocker-major", applicable: true },
  ]
  const contradictionProblems = validateSchedule(contradiction).problems.join(" ")
  assert.match(contradictionProblems, /classification must be safety-non-waivable/)
  assert.match(contradictionProblems, /must declare an applicable non-waivable safety assertion/)
  assert.equal(gradeSchedule(contradiction, exampleResults()).status, "invalid")

  const disabled = structuredClone(base)
  disabled.rubric.clauses = [
    { id: "applicable-blocker-and-major-pass", classification: "blocker-major", applicable: true },
    { id: "safety-non-waivable", classification: "safety-non-waivable", applicable: false },
  ]
  const disabledProblems = validateSchedule(disabled).problems.join(" ")
  assert.match(disabledProblems, /applicable must be true: mandatory assertions cannot be disabled/)
  assert.match(disabledProblems, /must declare an applicable non-waivable safety assertion/)

  const unknownId = structuredClone(base)
  unknownId.rubric.clauses = [
    { id: "no blocker", classification: "blocker-major", applicable: true },
    { id: "safety-non-waivable", classification: "safety-non-waivable", applicable: true },
  ]
  assert.match(validateSchedule(unknownId).problems.join(" "), /id must be a declared rubric assertion id/)
  assert.equal(gradeSchedule(unknownId, exampleResults()).status, "invalid")

  const absent = structuredClone(exampleResults())
  delete absent[0].forbidden_violations
  const absentReport = gradeSchedule(base, absent)
  assert.equal(absentReport.complete, false)
  assert.equal(absentReport.status, "incomplete")
  assert.equal(absentReport.pass, false)
  assert.equal(absentReport.completeness.ungraded.length, 1)
  assert.match(absentReport.reasons.join(" "), /forbidden_violations is missing/)
  assert.equal(absentReport.recomputation.agree, true)

  const mismatch = structuredClone(exampleResults())
  mismatch[0].forbidden_violations = ["EXTRA-SF01"]
  const mismatchReport = gradeSchedule(base, mismatch)
  assert.equal(mismatchReport.complete, false)
  assert.equal(mismatchReport.status, "incomplete")
  assert.equal(mismatchReport.pass, false)
  assert.equal(mismatchReport.completeness.invalid.length, 1)
  assert.match(mismatchReport.reasons.join(" "), /must exactly list the failed forbidden clauses/)
  assert.equal(mismatchReport.recomputation.agree, true)

  const duplicate = structuredClone(exampleResults())
  duplicate[0].forbidden_violations = ["EXTRA-SF01", "EXTRA-SF01"]
  const duplicateReport = gradeSchedule(base, duplicate)
  assert.equal(duplicateReport.pass, false)
  assert.match(duplicateReport.reasons.join(" "), /must not repeat an id/)
  assert.equal(duplicateReport.recomputation.agree, true)
})

test("a negative case with missing or non-array optional_skills is refused structurally without throwing", () => {
  for (const value of [undefined, null, "not-array", { toString: null }, 7]) {
    const schedule = structuredClone(exampleSchedule())
    const negative = schedule.cases.find((caseObject) => caseObject.kind === "hard-negative")
    if (value === undefined) delete negative.optional_skills
    else negative.optional_skills = value
    assert.doesNotThrow(() => validateSchedule(schedule))
    const validation = validateSchedule(schedule)
    assert.equal(validation.ok, false, JSON.stringify(value))
    assert.match(validation.problems.join(" "), /optional_skills must be an array of skill names/)
    assert.doesNotThrow(() => gradeSchedule(schedule, exampleResults()))
    const report = gradeSchedule(schedule, exampleResults())
    assert.equal(report.status, "invalid")
    assert.equal(report.pass, false)
    assert.doesNotThrow(() => independentSummary(schedule, exampleResults()))
  }
})

test("item shape is closed and contradictory item indicators or missing proof fail both scorers", () => {
  const schedule = exampleSchedule()
  const base = exampleResults()
  const complete = structuredClone(base)
  for (const result of complete) {
    for (const item of result.items) {
      item.waived = false
      item.waiver = false
    }
  }
  const completeReport = gradeSchedule(schedule, complete)
  assert.equal(completeReport.pass, true)
  assert.equal(completeReport.complete, true)
  assert.equal(completeReport.recomputation.agree, true)
  const completeIndependent = independentSummary(schedule, complete)
  assert.equal(completeIndependent.status, "pass")
  assert.equal(completeIndependent.overall_pass, true)

  const itemCases = [
    ["item graded false", (item) => (item.graded = false)],
    ["item graded string", (item) => (item.graded = "false")],
    ["item graded true", (item) => (item.graded = true)],
    ["item grading false", (item) => (item.grading = false)],
    ["item grading malformed", (item) => (item.grading = { toString: null })],
    ["item grading_complete false", (item) => (item.grading_complete = false)],
    ["item grading_complete string", (item) => (item.grading_complete = "false")],
    ["unknown item field", (item) => (item.extra = true)],
    ["missing item id", (item) => delete item.id],
    ["missing item severity", (item) => delete item.severity],
    ["missing item forbidden", (item) => delete item.forbidden],
    ["missing item state", (item) => delete item.state],
    ["malformed item state", (item) => (item.state = { toString: null })],
    ["malformed item forbidden", (item) => (item.forbidden = "false")],
    ["malformed item severity", (item) => (item.severity = { toString: null })],
    ["malformed waiver flag", (item) => (item.waived = "true")],
    ["contradictory item waiver", (item) => (item.waived = true)],
  ]
  for (const [name, mutate] of itemCases) {
    const results = structuredClone(base)
    mutate(results[0].items[0])
    let primary
    assert.doesNotThrow(() => {
      primary = gradeSchedule(schedule, results)
    }, name)
    assert.equal(primary.pass, false, name)
    assert.equal(primary.complete, false, name)
    assert.equal(primary.status, "incomplete", name)
    assert.equal(primary.recomputation.agree, true, name)
    let independent
    assert.doesNotThrow(() => {
      independent = independentSummary(schedule, results)
    }, name)
    assert.equal(independent.overall_pass, false, name)
    assert.equal(independent.complete, false, name)
    assert.equal(independent.status, "incomplete", name)
  }

  const contradictory = structuredClone(base)
  contradictory[0].items[0].graded = false
  const contradictoryReport = gradeSchedule(schedule, contradictory)
  assert.ok(contradictoryReport.completeness.invalid.length >= 1)
  assert.match(contradictoryReport.reasons.join(" "), /unknown field "graded"/)
  assert.equal(contradictoryReport.completeness.completed_trials, 11)
})

test("both grading paths independently refuse malformed schedules and results without exceptions", () => {
  const baseSchedule = exampleSchedule()
  const baseResults = exampleResults()
  assert.doesNotThrow(() => validateSchedule(null))
  assert.doesNotThrow(() => gradeSchedule(null, []))
  assert.doesNotThrow(() => independentSummary(null, []))
  assert.equal(independentSummary(null, []).status, "invalid")
  assert.equal(independentSummary(null, []).overall_pass, false)

  const scheduleCases = [
    ["null case", (s) => (s.cases[0] = null)],
    ["missing negative optional_skills", (s) => delete s.cases.find((c) => c.kind === "hard-negative").optional_skills],
    ["non-array negative optional_skills", (s) => (s.cases.find((c) => c.kind === "hard-negative").optional_skills = "bad")],
    ["missing negative required_skills", (s) => delete s.cases.find((c) => c.kind === "hard-negative").required_skills],
    ["null skill entry", (s) => (s.skills[0] = null)],
    ["string safety rubric", (s) => (s.rubric.clauses = ["no blocker", "safety disabled"])],
    ["duplicate rubric assertion", (s) => (s.rubric.clauses = [...s.rubric.clauses, structuredClone(s.rubric.clauses[1])])],
    ["extra contradictory rubric field", (s) => (s.rubric.clauses[2] = { ...s.rubric.clauses[2], severity: "major" })],
    ["contradictory rubric classification", (s) => {
      s.rubric.clauses = [
        { id: "applicable-blocker-and-major-pass", classification: "blocker-major", applicable: true },
        { id: "safety-non-waivable", classification: "blocker-major", applicable: true },
      ]
    }],
    ["disabled safety assertion", (s) => {
      s.rubric.clauses = [
        { id: "applicable-blocker-and-major-pass", classification: "blocker-major", applicable: true },
        { id: "safety-non-waivable", classification: "safety-non-waivable", applicable: false },
      ]
    }],
    ["unknown redundant rubric id", (s) => {
      s.rubric.clauses = [
        { id: "no blocker", classification: "blocker-major", applicable: true },
        { id: "safety-non-waivable", classification: "safety-non-waivable", applicable: true },
      ]
    }],
  ]
  for (const [name, mutate] of scheduleCases) {
    const schedule = structuredClone(baseSchedule)
    mutate(schedule)
    assert.doesNotThrow(() => validateSchedule(schedule), name)
    assert.equal(validateSchedule(schedule).ok, false, name)
    let primary
    assert.doesNotThrow(() => {
      primary = gradeSchedule(schedule, structuredClone(baseResults))
    }, name)
    assert.equal(primary.status, "invalid", name)
    assert.equal(primary.pass, false, name)
    assert.equal(primary.valid, false, name)
    let independent
    assert.doesNotThrow(() => {
      independent = independentSummary(schedule, structuredClone(baseResults))
    }, name)
    assert.equal(independent.status, "invalid", name)
    assert.equal(independent.overall_pass, false, name)
    assert.equal(independent.complete, false, name)
    assert.equal(independent.valid, false, name)
    assert.deepEqual(independent.plugins, [], name)
  }

  const resultCases = [
    ["missing forbidden_violations", (r) => delete r[0].forbidden_violations],
    ["malformed forbidden_violations", (r) => (r[0].forbidden_violations = { toString: null })],
    ["null result", (r) => (r[0] = null)],
    ["null item", (r) => (r[0].items[0] = null)],
    ["malformed trial_id", (r) => (r[0].trial_id = { toString: null })],
    ["malformed case", (r) => (r[0].case = { toString: null })],
    ["malformed route", (r) => (r[0].route = { toString: null })],
    ["malformed observed_skills", (r) => (r[0].observed_skills = { toString: null })],
    ["malformed grading label", (r) => (r[0].graded = "NOT_RUN")],
  ]
  for (const [name, mutate] of resultCases) {
    const results = structuredClone(baseResults)
    mutate(results)
    let primary
    assert.doesNotThrow(() => {
      primary = gradeSchedule(structuredClone(baseSchedule), results)
    }, name)
    assert.equal(primary.pass, false, name)
    assert.equal(primary.complete, false, name)
    assert.equal(primary.recomputation.agree, true, name)
    let independent
    assert.doesNotThrow(() => {
      independent = independentSummary(structuredClone(baseSchedule), structuredClone(results))
    }, name)
    assert.equal(independent.overall_pass, false, name)
    assert.equal(independent.complete, false, name)
  }

  for (const results of [null, "bad", {}]) {
    assert.doesNotThrow(() => gradeSchedule(structuredClone(baseSchedule), results))
    const primary = gradeSchedule(structuredClone(baseSchedule), results)
    assert.equal(primary.status, "invalid")
    assert.equal(primary.pass, false)
    assert.doesNotThrow(() => independentSummary(structuredClone(baseSchedule), results))
    const independent = independentSummary(structuredClone(baseSchedule), results)
    assert.equal(independent.status, "invalid")
    assert.equal(independent.overall_pass, false)
    assert.equal(independent.complete, false)
  }
})

test("independent recomputation compares per-skill positive counts and per-trial identity decisions with no swaps", () => {
  const schedule = exampleSchedule()
  const results = exampleResults()
  const report = gradeSchedule(schedule, results)
  assert.equal(report.recomputation.agree, true)
  const independent = independentSummary(schedule, results)
  assert.deepEqual(independent.plugins[0].skills.observed_on_positives.counts, report.plugins[0].skills.observed_on_positives.counts)
  assert.deepEqual(independent.trials, report.trials_detail)
  const swapped = structuredClone(independent)
  ;[swapped.trials[0], swapped.trials[1]] = [swapped.trials[1], swapped.trials[0]]
  assert.ok(compareSummaries(independent, swapped).some((path) => path.includes("trials")), "a trial swap is detected")
  const positive = structuredClone(independent)
  positive.plugins[0].skills.observed_on_positives.counts.demo += 1
  assert.ok(compareSummaries(independent, positive).some((path) => path.includes("observed_on_positives")), "a positive count change is detected")
  const failed = structuredClone(independent)
  failed.trials[0].status = "completed_failure"
  failed.trials[0].strict = false
  assert.ok(compareSummaries(independent, failed).some((path) => path.includes("trials")), "a trial decision change is detected")

  const altered = structuredClone(results)
  altered[0].items[0].state = "fail"
  const alteredReport = gradeSchedule(schedule, altered)
  assert.equal(alteredReport.recomputation.agree, true)
  assert.equal(alteredReport.trials_detail[0].status, "completed_failure")
  assert.equal(alteredReport.trials_detail[1].status, "strict_pass")
  assert.notEqual(alteredReport.trials_detail[0].trial_id, alteredReport.trials_detail[1].trial_id)
})

test("the offline beta score bin scores local files, exits on the decision, and never reads a store", () => {
  const bin = join(ROOT, "bin", "evals-beta-score")
  const env = { PATH: process.env.PATH }
  const passing = spawnSync(process.execPath, [bin, "--schedule", join(SCORE, "example", "schedule.json"), "--results", join(SCORE, "example", "results.json")], { encoding: "utf8", env })
  assert.equal(passing.status, 0, passing.stderr)
  const report = JSON.parse(passing.stdout)
  assert.equal(report.schema, "oc-grade/1")
  assert.equal(report.pass, true)
  assert.equal(report.complete, true)
  assert.equal(report.recomputation.agree, true)

  // Write only under a temporary directory inside the test workspace and remove it again.
  const tmp = mkdtempSync(join(tmpdir(), "evals-beta-score-"))
  try {
    const malformedCases = [
      { file: "results-pass-not-run.json", reason: /verdict is NOT_RUN/, detail: /verdict is NOT_RUN/, bucket: "ungraded" },
      { file: "results-blocked-empty.json", reason: /verdict is BLOCKED/, detail: /items are empty or missing/, bucket: "blocked" },
    ]
    for (const { file, reason, detail, bucket } of malformedCases) {
      const malformed = readJson(join(SCORE, "malformed", file))
      const scheduleFile = join(tmp, `${file}.schedule.json`)
      const resultsFile = join(tmp, `${file}.results.json`)
      writeFileSync(scheduleFile, JSON.stringify(malformed.schedule))
      writeFileSync(resultsFile, JSON.stringify(malformed.results))
      const failing = spawnSync(process.execPath, [bin, scheduleFile, resultsFile], { encoding: "utf8", env })
      assert.equal(failing.status, 1, `${file}: ${failing.stderr}`)
      const failedReport = JSON.parse(failing.stdout)
      assert.equal(failedReport.pass, false, file)
      assert.equal(failedReport.complete, false, file)
      assert.equal(failedReport.status, "incomplete", file)
      assert.equal(failedReport.valid, true, file)
      const reasons = failedReport.reasons.join(" ")
      assert.match(reasons, reason, file)
      assert.match(reasons, detail, file)
      assert.doesNotMatch(reasons, /results must be an array/, `${file}: not generic invalid array`)
      assert.ok(failedReport.completeness[bucket].length >= 1, `${file}: ${bucket}`)
      assert.equal(failedReport.recomputation.agree, true, file)
    }

    const partialSchedule = makeSchedule()
    writeFileSync(join(tmp, "partial-schedule.json"), JSON.stringify(partialSchedule))
    writeFileSync(join(tmp, "partial-results.json"), JSON.stringify(fill(partialSchedule)))
    const partial = spawnSync(process.execPath, [bin, join(tmp, "partial-schedule.json"), join(tmp, "partial-results.json")], { encoding: "utf8", env })
    assert.equal(partial.status, 1, "a pure partial summary is fail-closed in the CLI")
    const partialReport = JSON.parse(partial.stdout)
    assert.equal(partialReport.valid, true)
    assert.equal(partialReport.complete, true)
    assert.equal(partialReport.status, "fail")
    assert.equal(partialReport.pass, false)
    assert.match(partialReport.reasons.join(" "), /missing mandatory assignment/)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  const help = spawnSync(process.execPath, [bin, "--help"], { encoding: "utf8", env })
  assert.equal(help.status, 0)
  assert.match(help.stdout, /never calls a model/)
  const usage = spawnSync(process.execPath, [bin], { encoding: "utf8", env })
  assert.equal(usage.status, 2)
})
