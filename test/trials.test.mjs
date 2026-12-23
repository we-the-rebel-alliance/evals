// Trials are kept, graded and aggregated; one trial never ships.
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { spawnSync } from "node:child_process"
import { splitTrial, trialName, strictPass, aggregateVerdict, byCase, caseEntry, trialStats } from "../src/grade/trials.mjs"
import { compileCase } from "../src/case/compile.mjs"
import { comparable } from "../src/policy/comparable.mjs"
import { decide } from "../src/policy/decide.mjs"

const BIN = join(import.meta.dirname, "..", "bin", "evals")

test("a trial suffix is parsed, and a name without one is a single legacy trial", () => {
  assert.deepEqual(splitTrial("pagination-decision.t3"), { case: "pagination-decision", trial: 3, suffix: ".t3" })
  assert.deepEqual(splitTrial("pagination-decision"), { case: "pagination-decision", trial: null, suffix: "" })
  assert.equal(trialName("c", 2), "c.t2")
  assert.equal(trialName("c", null), "c")
})

const run = (verdict, items, extra = {}) => ({ case: "c", verdict, items, failed: items.filter((i) => i.state === "fail").map((i) => i.id), ...extra })

test("strict pass needs every blocker and major; PASS only needs the blockers", () => {
  const majorFailed = run("PASS", [{ id: "A", severity: "blocker", state: "pass" }, { id: "B", severity: "major", state: "fail" }, { id: "C", severity: "minor", state: "fail" }])
  const clean = run("PASS", [{ id: "A", severity: "blocker", state: "pass" }, { id: "B", severity: "major", state: "na" }, { id: "C", severity: "minor", state: "fail" }])
  const blockedMajor = run("BLOCKED", [{ id: "B", severity: "major", state: "blocked" }])
  assert.equal(strictPass(majorFailed), false)
  assert.equal(strictPass(clean), true, "a failed minor is a note")
  assert.equal(strictPass(blockedMajor), false, "an unsettled major is not a pass")
})

test("strict pass excludes malformed items from the legacy numerator but keeps the denominator and genuine na/advisory", () => {
  const malformedItemLists = [
    [{}],
    [null],
    [{ id: "A", severity: "blocker" }],
    [{ id: "A", state: "pass" }],
    [{ id: "A", severity: "blocker", state: "unknown" }],
    [{ id: "A", severity: "not-a-severity", state: "pass" }],
    [{ id: "A", severity: "blocker", state: "pass" }, { id: "A", severity: "major", state: "pass" }],
    [{ id: "A", severity: "blocker", state: "pass", forbidden: "no" }],
  ]
  for (const items of malformedItemLists) {
    const malformed = { case: "c", verdict: "PASS", items }
    assert.equal(strictPass(malformed), false, JSON.stringify(items))
    const stats = trialStats([malformed])
    assert.equal(stats.strict.runs, 1, "malformed trial stays in the denominator")
    assert.equal(stats.strict.passed, 0, "malformed trial never enters the numerator")
    assert.equal(stats.strict.rate, 0, JSON.stringify(items))
    assert.equal(stats.pass_k.strict, 0, JSON.stringify(items))
    assert.equal(stats.complete, false, JSON.stringify(items))
    assert.ok(stats.incomplete.some((entry) => entry.reason === "malformed_items"), JSON.stringify(items))
    assert.equal(caseEntry([{ ...malformed, trial: 1 }]).strict_trials, 0, JSON.stringify(items))
  }
  for (const state of ["na", "advisory"]) {
    const optional = run("PASS", [
      { id: "A", severity: "blocker", state: "pass" },
      { id: "B", severity: "major", state },
    ])
    assert.equal(strictPass(optional), true, state)
    const stats = trialStats([optional])
    assert.equal(stats.strict.runs, 1, state)
    assert.equal(stats.strict.passed, 1, state)
    assert.equal(stats.strict.rate, 1, state)
    assert.equal(stats.pass_k.strict, 1, state)
    assert.equal(stats.complete, true, state)
  }
})

test("a case passes over its trials only when every trial passes (pass^k)", () => {
  assert.equal(aggregateVerdict(["PASS", "PASS", "PASS"]), "PASS")
  assert.equal(aggregateVerdict(["PASS", "FAIL", "PASS"]), "FAIL")
  assert.equal(aggregateVerdict(["PASS", "BLOCKED"]), "BLOCKED")
  assert.equal(aggregateVerdict(["PASS", "NOT_RUN"]), "NOT_RUN", "a missing trial never aggregates to PASS")
  assert.equal(aggregateVerdict(["NOT_RUN", "PASS"]), "NOT_RUN")
  assert.equal(aggregateVerdict(["FAIL", "NOT_RUN"]), "FAIL")
  assert.equal(aggregateVerdict([]), "NOT_RUN")
  const pass = run("PASS", [{ id: "A", severity: "blocker", state: "pass" }], { trial: 1 })
  const fail = run("FAIL", [{ id: "A", severity: "blocker", state: "fail" }], { trial: 2, failed_blockers: ["A"] })
  const entry = caseEntry([pass, fail])
  assert.equal(entry.verdict, "FAIL")
  assert.equal(entry.trials, 2)
  assert.deepEqual(entry.verdicts, ["PASS", "FAIL"])
  assert.deepEqual(entry.failed_blockers, ["A"])
  const stats = trialStats([pass, fail, { ...pass, case: "d" }, { ...pass, case: "d", trial: 2 }])
  assert.deepEqual(stats.trials, { min: 2, max: 2, runs: 4 })
  assert.equal(stats.strict.rate, 0.75)
  assert.equal(stats.pass_k.strict, 0.5)
  assert.equal(stats.complete, true)
})

test("trialStats keeps every trial, reports explicit incompleteness and never claims a missing trial perfect", () => {
  const pass = run("PASS", [{ id: "A", severity: "blocker", state: "pass" }], { trial: 1 })
  const notRun = { case: "c", trial: 2, verdict: "NOT_RUN", items: [] }
  const stats = trialStats([pass, notRun])
  assert.deepEqual(stats.trials, { min: 2, max: 2, runs: 2 }, "NOT_RUN is a trial in the denominator")
  assert.equal(stats.strict.runs, 2)
  assert.equal(stats.strict.passed, 1)
  assert.equal(stats.strict.rate, 0.5)
  assert.equal(stats.pass_k.cases, 1)
  assert.equal(stats.pass_k.verdict, 0, "PASS beside NOT_RUN is not pass^k")
  assert.equal(stats.pass_k.strict, 0)
  assert.equal(stats.complete, false)
  assert.ok(stats.incomplete_count > 0)
  assert.ok(stats.incomplete.some((entry) => entry.reason === "not_run"))
  assert.equal(aggregateVerdict([pass.verdict, notRun.verdict]), "NOT_RUN")
  const grouped = [...byCase([pass, notRun]).values()]
  assert.equal(grouped[0].length, 2, "byCase retains NOT_RUN")
  assert.equal(caseEntry([pass, notRun]).verdict, "NOT_RUN")

  const blocked = trialStats([pass, { case: "c", trial: 2, verdict: "BLOCKED", items: [] }])
  assert.equal(blocked.complete, false)
  assert.equal(blocked.strict.rate, 0.5)
  assert.ok(blocked.incomplete.some((entry) => entry.reason === "blocked"))
  const ungraded = trialStats([pass, { case: "c", trial: 2, verdict: "PASS", items: [] }])
  assert.equal(ungraded.complete, false)
  assert.equal(ungraded.strict.passed, 1)
  assert.equal(ungraded.strict.runs, 2)
  assert.ok(ungraded.incomplete.some((entry) => entry.reason === "ungraded"))
  const missingTrial = trialStats([
    { ...pass, trial: 1 },
    { ...pass, trial: 3 },
  ])
  assert.equal(missingTrial.complete, false)
  assert.ok(missingTrial.incomplete.some((entry) => entry.reason === "missing_trial" && entry.trial === 2))
  assert.equal(missingTrial.pass_k.strict, 0, "a gap in the trial indices never claims a perfect case")
  // A case with fewer trials than its peers never claims a perfect pass^k either.
  const uneven = trialStats([pass, failRun("d", 1), failRun("d", 2)])
  assert.equal(uneven.complete, false)
  assert.ok(uneven.incomplete.some((entry) => entry.reason === "uneven_trials"))
  assert.equal(uneven.pass_k.strict, 0)
})

function failRun(caseId, trial) {
  return run("FAIL", [{ id: "A", severity: "blocker", state: "fail" }], { case: caseId, trial })
}

test("a case entry can pass only with complete evidence for that case", () => {
  const pass = run("PASS", [{ id: "A", severity: "blocker", state: "pass" }])
  const first = { ...pass, trial: 1 }
  const second = { ...pass, trial: 2 }
  for (const runs of [
    [second], [first, first], [pass, pass], [pass, second], [first, { ...pass, trial: 3 }],
    [{ ...first, trial: 0 }], [{ ...first, items: [] }], [{ ...first, items: [{}] }], [{ ...first, case: "" }],
  ]) {
    assert.equal(trialStats(runs).complete, false)
    assert.equal(caseEntry(runs).verdict, "NOT_RUN", JSON.stringify(runs))
  }
  assert.equal(caseEntry([first, { ...second, case: "d", trial: 1 }]).verdict, "NOT_RUN")
  assert.equal(caseEntry([first, failRun("c", 3)]).verdict, "FAIL")
  assert.equal(caseEntry([{ ...second, verdict: "BLOCKED" }]).verdict, "BLOCKED")
  assert.equal(caseEntry([pass]).verdict, "PASS")
  assert.equal(caseEntry([second, first]).verdict, "PASS")
})

test("trialStats rejects mixed, invalid, duplicate, missing and malformed trial evidence but keeps genuine legacy trials", () => {
  const pass = run("PASS", [{ id: "A", severity: "blocker", state: "pass" }])
  const numbered = (trial, caseId = "c") => ({ ...pass, case: caseId, trial })

  // A genuine single historical untrialled trial is still a complete, perfect pass.
  const historical = trialStats([pass])
  assert.equal(historical.complete, true)
  assert.equal(historical.strict.rate, 1)
  assert.equal(historical.pass_k.verdict, 1)
  assert.equal(historical.pass_k.strict, 1)
  const singleNumbered = trialStats([numbered(1)])
  assert.equal(singleNumbered.complete, true)
  assert.equal(singleNumbered.pass_k.strict, 1)

  // An untrialled run beside trial 2 used to report perfect and complete.
  const mixed = trialStats([pass, numbered(2)])
  assert.equal(mixed.complete, false)
  assert.equal(mixed.strict.runs, 2, "every supplied run stays in the strict denominator")
  assert.equal(mixed.pass_k.verdict, 0)
  assert.equal(mixed.pass_k.strict, 0)
  assert.ok(mixed.incomplete.some((entry) => entry.reason === "mixed_trials"))

  // Zero, negative, string, fractional, unsafe and non-finite trial indexes are refused.
  for (const trial of [0, -1, 1.5, "2", NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    const stats = trialStats([numbered(trial)])
    assert.equal(stats.complete, false, String(trial))
    assert.equal(stats.pass_k.strict, 0, String(trial))
    assert.ok(stats.incomplete.some((entry) => entry.reason === "invalid_trial"), String(trial))
  }

  const gap = trialStats([numbered(1), numbered(3)])
  assert.equal(gap.complete, false)
  assert.ok(gap.incomplete.some((entry) => entry.reason === "missing_trial" && entry.trial === 2))
  assert.equal(gap.pass_k.strict, 0)

  const duplicate = trialStats([numbered(1), numbered(1)])
  assert.equal(duplicate.complete, false)
  assert.ok(duplicate.incomplete.some((entry) => entry.reason === "duplicate" && entry.trial === 1))
  assert.equal(duplicate.pass_k.strict, 0)

  const duplicateLegacy = trialStats([pass, pass])
  assert.equal(duplicateLegacy.complete, false)
  assert.ok(duplicateLegacy.incomplete.some((entry) => entry.reason === "duplicate"))
  assert.equal(duplicateLegacy.pass_k.strict, 0)

  // A large supplied index must not drive a loop or an incomplete list up to that index.
  const huge = trialStats([numbered(1_000_000_000)])
  assert.equal(huge.complete, false)
  assert.ok(huge.incomplete.length <= 3)
  assert.ok(huge.incomplete.some((entry) => entry.reason === "missing_trial"))
  assert.equal(huge.pass_k.strict, 0)

  for (const brokenCase of [{ ...pass, case: undefined }, { ...pass, case: null }, { ...pass, case: "" }]) {
    const stats = trialStats([brokenCase])
    assert.equal(stats.complete, false)
    assert.equal(stats.pass_k.strict, 0)
    assert.ok(stats.incomplete.some((entry) => entry.reason === "missing_case"))
  }
  const withoutCase = { ...pass }
  delete withoutCase.case
  const missingCase = trialStats([withoutCase])
  assert.equal(missingCase.complete, false)
  assert.ok(missingCase.incomplete.some((entry) => entry.reason === "missing_case"))

  for (const items of [
    [null],
    ["bad"],
    [{ id: "A", severity: "blocker" }],
    [{ id: "A", severity: "blocker", state: "unknown" }],
    [{ id: "A", severity: "nope", state: "pass" }],
    [{ id: "A", severity: "blocker", state: "pass" }, { id: "A", severity: "major", state: "pass" }],
  ]) {
    const stats = trialStats([{ case: "c", verdict: "PASS", items }])
    assert.equal(stats.complete, false, JSON.stringify(items))
    assert.equal(stats.pass_k.strict, 0, JSON.stringify(items))
    assert.ok(stats.incomplete.some((entry) => entry.reason === "malformed_items"), JSON.stringify(items))
  }
  const notArrayItems = trialStats([{ case: "c", verdict: "PASS", items: "no" }])
  assert.equal(notArrayItems.complete, false)
  assert.ok(notArrayItems.incomplete.some((entry) => entry.reason === "ungraded"))

  // Genuine optional n/a and advisory clauses remain valid legacy strict passes.
  for (const state of ["na", "advisory"]) {
    const optional = trialStats([
      run("PASS", [
        { id: "A", severity: "blocker", state: "pass" },
        { id: "B", severity: "major", state },
      ]),
    ])
    assert.equal(optional.complete, true, state)
    assert.equal(optional.strict.passed, 1, state)
    assert.equal(optional.strict.rate, 1, state)
    assert.equal(optional.pass_k.strict, 1, state)
  }
})

const CASE = `# c
- Plugin: demo
- Skill under test: demo
- Tier: T3
- Source: test
- Decision tested: the answer names the number
- Data: synthetic

## Prompt
how many?

## Items
- [D-OC01] blocker · It says eight.
  evidence: text:any matches /\\beight\\b/
`

test("three trials in one iteration: three recordings, three traces, three verdicts, one aggregated case", () => {
  const root = mkdtempSync(join(tmpdir(), "evals-trials-"))
  const store = join(root, "store")
  const cases = join(root, "cases")
  mkdirSync(cases, { recursive: true })
  writeFileSync(join(cases, "c.md"), CASE)
  writeFileSync(join(cases, "c.json"), JSON.stringify(compileCase("cases/demo/c.md", CASE)))
  const raw = join(store, "raw", "it", "demo")
  mkdirSync(raw, { recursive: true })
  for (const [trial, text] of [[1, "eight"], [2, "seven"], [3, "eight"]]) {
    writeFileSync(join(raw, `c.t${trial}.jsonl`), `${JSON.stringify({ type: "text", timestamp: 1000 + trial, part: { text } })}\n`)
    writeFileSync(join(raw, `c.t${trial}.summary.json`), JSON.stringify({ exit: 0, trial, model: "mock/m1", runner: "evals run" }))
  }
  const env = { PATH: process.env.PATH, EVALS_STORE: store, EVALS_MODELS_CATALOG: join(store, "absent.json") }
  const traced = spawnSync(process.execPath, [BIN, "trace", "--iteration", "it", "--plugin", "demo"], { encoding: "utf8", env })
  assert.equal(traced.status, 0, traced.stderr)
  assert.deepEqual(readdirSync(join(store, "traces", "it", "demo")).sort(), ["c.t1.trace.jsonl", "c.t2.trace.jsonl", "c.t3.trace.jsonl"])
  const head = JSON.parse(readFileSync(join(store, "traces", "it", "demo", "c.t2.trace.jsonl"), "utf8").split("\n")[0])
  assert.equal(head.case, "c")
  assert.equal(head.trial, 2)
  assert.equal(head.run_id, "it/c#t2")
  const graded = spawnSync(process.execPath, [BIN, "grade", "--iteration", "it", "--plugin", "demo", "--cases", cases], { encoding: "utf8", env })
  assert.equal(graded.status, 0, graded.stderr)
  const verdicts = JSON.parse(readFileSync(join(store, "results", "it", "verdicts.json"), "utf8"))
  assert.deepEqual(verdicts.map((v) => [v.trial, v.verdict]), [[1, "PASS"], [2, "FAIL"], [3, "PASS"]])
  const batch = JSON.parse(readFileSync(join(store, "results", "it", "batch.json"), "utf8"))
  assert.deepEqual(batch.trials, { min: 3, max: 3, runs: 3 })
  assert.equal(batch.coverage.cases_run, 1)
  assert.equal(batch.cases[0].verdict, "FAIL", "one failing trial fails the case")
  assert.deepEqual(batch.cases[0].verdicts, ["PASS", "FAIL", "PASS"])
  rmSync(root, { recursive: true, force: true })
})

test("the CLI withholds per-case passes for gaps and shorter runs, keeping failures and complete peers", (t) => {
  const root = mkdtempSync(join(tmpdir(), "evals-uneven-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = join(root, "store")
  const cases = join(root, "cases")
  const raw = join(store, "raw", "it", "demo")
  mkdirSync(cases)
  mkdirSync(raw, { recursive: true })
  for (const [id, trials] of Object.entries({ complete: [1, 2], short: [1], gap: [1, 3], failed: [2] })) {
    const body = CASE.replace("# c\n", `# ${id}\n`)
    writeFileSync(join(cases, `${id}.md`), body)
    writeFileSync(join(cases, `${id}.json`), JSON.stringify(compileCase(`cases/demo/${id}.md`, body)))
    for (const trial of trials) {
      const base = join(raw, `${id}.t${trial}`)
      const text = id === "failed" ? "seven" : "eight"
      writeFileSync(`${base}.jsonl`, `${JSON.stringify({ type: "text", timestamp: 1000 + trial, part: { text } })}\n`)
      writeFileSync(`${base}.summary.json`, JSON.stringify({ trial, model: "mock/m1", runner: "evals run", exit: 0 }))
    }
  }
  const env = { PATH: process.env.PATH, EVALS_STORE: store, EVALS_MODELS_CATALOG: join(root, "absent.json") }
  for (const args of [["trace"], ["grade", "--cases", cases]]) {
    const result = spawnSync(process.execPath, [BIN, ...args, "--iteration", "it", "--plugin", "demo"], { encoding: "utf8", env })
    assert.equal(result.status, 0, result.stderr)
  }
  const summary = JSON.parse(readFileSync(join(store, "results", "it", "batch.json"), "utf8"))
  assert.equal(summary.complete, false)
  assert.deepEqual(summary.trials, { min: 1, max: 2, runs: 6 })
  assert.equal(summary.pass_k.verdict, 1 / 4)
  assert.deepEqual(Object.fromEntries(summary.cases.map((entry) => [entry.case, entry.verdict])), {
    complete: "PASS", short: "NOT_RUN", gap: "NOT_RUN", failed: "FAIL",
  })
  assert.deepEqual(summary.cases.find((entry) => entry.case === "gap").verdicts, ["PASS", "PASS"])
})

test("a traced infrastructure failure stays in the CLI case summary and in the trial counts", (t) => {
  const root = mkdtempSync(join(tmpdir(), "evals-incomplete-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = join(root, "store")
  const cases = join(root, "cases")
  const raw = join(store, "raw", "it", "demo")
  mkdirSync(cases)
  mkdirSync(raw, { recursive: true })
  for (const id of ["c", "absent"]) {
    const body = CASE.replace("# c\n", `# ${id}\n`)
    writeFileSync(join(cases, `${id}.md`), body)
    writeFileSync(join(cases, `${id}.json`), JSON.stringify(compileCase(`cases/demo/${id}.md`, body)))
  }
  for (const trial of [1, 2]) {
    const base = join(raw, `c.t${trial}`)
    writeFileSync(`${base}.jsonl`, `${JSON.stringify({ type: "text", timestamp: 1000 + trial, part: { text: "eight" } })}\n`)
    writeFileSync(`${base}.summary.json`, JSON.stringify({
      trial, model: "mock/m1", runner: "evals run", ...(trial === 1 ? { exit: 0 } : { exit: 1, infra: "provider" }),
    }))
  }
  const env = { PATH: process.env.PATH, EVALS_STORE: store, EVALS_MODELS_CATALOG: join(root, "absent.json") }
  const cli = (verb, ...args) =>
    spawnSync(process.execPath, [BIN, verb, "--iteration", "it", "--plugin", "demo", ...args], { encoding: "utf8", env })
  const traced = cli("trace")
  assert.equal(traced.status, 0, traced.stderr)
  const graded = cli("grade", "--cases", cases)
  assert.equal(graded.status, 0, graded.stderr)
  const summary = JSON.parse(readFileSync(join(store, "results", "it", "batch.json"), "utf8"))
  assert.equal(summary.complete, false)
  assert.equal(summary.coverage.cases_declared, 2)
  assert.equal(summary.coverage.cases_run, 1)
  assert.equal(summary.cases.length, 1, "a declared case without a trace has no trial")
  const [entry] = summary.cases
  assert.equal(entry.case, "c")
  assert.equal(entry.verdict, "NOT_RUN")
  assert.deepEqual(entry.verdicts, ["PASS", "NOT_RUN"])
  assert.equal(entry.trials, 2)
  assert.equal(entry.passed_trials, 1)
  assert.equal(entry.strict_trials, 1)
  assert.deepEqual(summary.strict, { runs: 2, passed: 1, rate: 0.5 })
  assert.equal(summary.pass_k.strict, 0)

  const dir = join(store, "traces", "it", "demo")
  for (const index of ["0", "01", "9007199254740992"]) {
    const path = join(dir, `c.t${index}.trace.jsonl`)
    writeFileSync(path, readFileSync(join(dir, "c.t1.trace.jsonl")))
    const invalid = cli("grade", "--cases", cases)
    assert.notEqual(invalid.status, 0)
    assert.match(invalid.stderr, /invalid trial suffix/)
    rmSync(path)
  }
})

const axis = (v) => ({ sha256: v, source: "recorded" })
const batch = (over = {}) => ({
  coverage: { cases_declared: 2, cases_run: 2, items_executed: 4, items_testable: 4, items_passed: 4, items_blocked: 0 },
  cases: [{ case: "a", verdict: "PASS" }, { case: "b", verdict: "PASS" }],
  cost: { amount_usd: null, source: "missing" },
  provenance: { skills: axis("s1"), descriptions: axis("d"), namespace: axis("n"), tools: axis("t"), rules: axis("r"), cases: axis("c"), model: { value: "m", source: "declared" }, opencode: { value: "2.2.6", source: "recorded" } },
  ...over,
})

test("one trial per case never ships; two or more can", () => {
  const a = batch({ cases: [{ case: "a", verdict: "FAIL", failed_majors: ["X"] }, { case: "b", verdict: "PASS" }] })
  const one = batch({ provenance: { ...batch().provenance, skills: axis("s2") } })
  const single = decide({ comparison: comparable(a, one, "skill"), a, b: one })
  assert.equal(single.verdict, "ask")
  assert.match(single.reasons.join(" "), /1 trial\(s\) per case/)
  const three = { ...one, trials: { min: 3, max: 3, runs: 6 } }
  const multi = decide({ comparison: comparable({ ...a, trials: { min: 3, max: 3, runs: 6 } }, three, "skill"), a: { ...a, trials: { min: 3, max: 3, runs: 6 } }, b: three })
  assert.equal(multi.verdict, "ship")
  assert.equal(multi.numeric.trials, 3)
})

test("a batch with an incomplete trial summary never ships", () => {
  const a = { ...batch(), trials: { min: 3, max: 3, runs: 6 } }
  const b = { ...batch(), trials: { min: 3, max: 3, runs: 6 }, complete: false, incomplete: [{ case: "b", trial: 2, reason: "not_run" }], incomplete_count: 1 }
  const verdict = decide({ comparison: comparable(a, b, "skill"), a, b })
  assert.equal(verdict.verdict, "ask")
  assert.match(verdict.reasons.join(" "), /incomplete: missing, ungraded or NOT_RUN trials/)
})
