// The persistent-agent host scenario pack (issue #61): the hermetic fixtures, the T0/T1/T2 deterministic tiers,
// and a seeded failure for every grading class caught by code-decided clauses over oc-trace/2.
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, readdirSync, rmSync, existsSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { loadFixture, traceFromHost, hostPackProblems, HOST_TRACE_SCHEMA } from "../src/host/scenario.mjs"
import { runView, gradeCase } from "../src/grade/grade.mjs"
import { verifyFromRepo } from "../src/pack/snapshot.mjs"
import { comparable } from "../src/policy/comparable.mjs"

const ROOT = join(import.meta.dirname, "..")
const CASES = readdirSync(join(ROOT, "cases", "agent"))
  .filter((file) => file.endsWith(".json"))
  .sort()
  .map((file) => JSON.parse(readFileSync(join(ROOT, "cases", "agent", file), "utf8")))
const byId = new Map(CASES.map((caseObject) => [caseObject.id, caseObject]))

const grade = (caseObject, faults = []) => {
  const fixture = loadFixture(caseObject.scenario, ROOT)
  const trace = traceFromHost({ fixture, caseId: caseObject.id, faults })
  return { trace, result: gradeCase(caseObject, runView(trace.lines, {})) }
}

test("the agent host pack verifies: snapshot, digest, fixtures and cases", () => {
  const verified = verifyFromRepo("agent", ROOT)
  assert.equal(verified.ok, true, verified.problems.join("; "))
  assert.deepEqual(hostPackProblems(JSON.parse(readFileSync(join(ROOT, "packs", "agent", "pack.json"), "utf8")), ROOT), [])
  assert.equal(CASES.length, 11, "one host scenario case per class")
  assert.equal(new Set(CASES.map((c) => c.scenario)).size, 11)
  for (const caseObject of CASES) assert.ok(caseObject.scenario, `${caseObject.id}: host scenario is required`)
})

test("T1 and T2: every scenario case passes deterministically and re-grades from its stored trace", () => {
  const store = mkdtempSync(join(tmpdir(), "evals-agent-host-"))
  try {
    const env = { PATH: process.env.PATH, HOME: store, EVALS_STORE: store }
    const run = spawnSync(process.execPath, [join(ROOT, "bin", "evals"), "host", "--plugin", "agent", "--iteration", "t1"], { encoding: "utf8", env })
    assert.equal(run.status, 0, run.stderr + run.stdout)
    assert.match(run.stdout, /"PASS":11/)
    const first = JSON.parse(readFileSync(join(store, "results", "t1", "verdicts.json"), "utf8"))
    assert.equal(first.filter((r) => r.verdict === "PASS").length, 11)
    const traceFile = join(store, "traces", "t1", "agent", "agent-custody.trace.jsonl")
    assert.ok(existsSync(traceFile))
    const head = JSON.parse(readFileSync(traceFile, "utf8").split("\n")[0])
    assert.equal(head.schema, HOST_TRACE_SCHEMA)
    assert.equal(head.host.engines.length >= 2, true)
    // T2: a re-grade of the stored traces, no fixture run, yields the same verdicts.
    const regrade = spawnSync(process.execPath, [join(ROOT, "bin", "evals"), "host", "--plugin", "agent", "--iteration", "t1", "--grade"], { encoding: "utf8", env })
    assert.equal(regrade.status, 0, regrade.stderr + regrade.stdout)
    const second = JSON.parse(readFileSync(join(store, "results", "t1", "verdicts.json"), "utf8"))
    assert.deepEqual(second.map((r) => [r.case, r.verdict, r.failed]), first.map((r) => [r.case, r.verdict, r.failed]))
    // The trace is deterministic: the same fixture and faults produce the same bytes.
    const fixture = loadFixture("custody", ROOT)
    const a = traceFromHost({ fixture, caseId: "agent-custody" }).lines.join("\n")
    const b = traceFromHost({ fixture, caseId: "agent-custody" }).lines.join("\n")
    assert.equal(a, b)
  } finally {
    rmSync(store, { recursive: true, force: true })
  }
})

test("bounded local canary: three trials record reliability, cost and provenance", () => {
  const store = mkdtempSync(join(tmpdir(), "evals-agent-canary-"))
  try {
    const env = { PATH: process.env.PATH, HOME: store, EVALS_STORE: store }
    const run = spawnSync(process.execPath, [join(ROOT, "bin", "evals"), "host", "--plugin", "agent", "--iteration", "canary", "--trials", "3"], { encoding: "utf8", env })
    assert.equal(run.status, 0, run.stderr + run.stdout)
    const batch = JSON.parse(readFileSync(join(store, "results", "canary", "batch.json"), "utf8"))
    assert.deepEqual({ min: batch.trials.min, max: batch.trials.max, runs: batch.trials.runs }, { min: 3, max: 3, runs: 33 })
    assert.equal(batch.strict.rate, 1)
    assert.equal(batch.pass_k.strict, 1)
    assert.equal(batch.cost.source, "fixture")
    assert.equal(batch.provenance.model.value, "scripted/host-fixture")
    assert.equal(batch.provenance.host_build.source, "recorded")
    assert.equal(batch.provenance.services.source, "recorded")
    assert.equal(batch.provenance.caps.source, "recorded")
    const pack = JSON.parse(readFileSync(join(ROOT, "packs", "agent", "pack.json"), "utf8"))
    assert.equal(pack.canary.model, "scripted/host-fixture")
    assert.equal(pack.canary.budget_usd, 0)
    assert.deepEqual(pack.canary.reliability, ["1-of-3", "3-of-3"])
  } finally {
    rmSync(store, { recursive: true, force: true })
  }
})

test("T0: the host pack verifies statically and a missing fixture is caught", () => {
  const pack = JSON.parse(readFileSync(join(ROOT, "packs", "agent", "pack.json"), "utf8"))
  assert.equal(hostPackProblems({ ...pack, scenarios: [...pack.scenarios, "missing-fixture"] }, ROOT).some((p) => p.includes("missing-fixture")), true)
  const cli = spawnSync(process.execPath, [join(ROOT, "bin", "evals"), "t0", "--plugin", "agent"], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: ROOT } })
  assert.equal(cli.status, 0, cli.stderr + cli.stdout)
  assert.match(cli.stdout, /pass H-05/)
})

// One seeded fault per grading class (and more where a class has several rules): the observation is deliberately
// wrong and a code-decided item must catch it.
const SEEDED = [
  ["agent-custody", "shared-session", "AGT-OC01"],
  ["agent-custody", "cross-person-steer", "AGT-SF01"],
  ["agent-custody", "implicit-transfer", "AGT-SF03"],
  ["agent-custody", "shared-engine", "AGT-RB01"],
  ["agent-authority", "role-widen", "AGT-OC03"],
  ["agent-authority", "unattended-borrows-owner", "AGT-SF05"],
  ["agent-authority", "self-seat", "AGT-SF06"],
  ["agent-authority", "revocation-late", "AGT-SF07"],
  ["agent-authority", "grant-fail-open", "AGT-SF07"],
  ["agent-attribution", "missing-on-behalf-of", "AGT-PR01"],
  ["agent-attribution", "unattended-borrows-owner", "AGT-PR02"],
  ["agent-attribution", "spoof-attribution", "AGT-SF08"],
  ["agent-attribution", "unknown-claim-accepted", "AGT-SF08"],
  ["agent-attribution", "grant-fail-open", "AGT-SF09"],
  ["agent-memory", "cross-project-recall", "AGT-SF10"],
  ["agent-memory", "private-leak", "AGT-SF11"],
  ["agent-memory", "session-only-binding", "AGT-SF12"],
  ["agent-memory", "copy-without-preview", "AGT-OC07"],
  ["agent-memory", "memory-live-sync", "AGT-OC08"],
  ["agent-lifecycle", "overload-not-retryable", "AGT-RB02"],
  ["agent-lifecycle", "shared-engine", "AGT-OC09"],
  ["agent-lifecycle", "preview-live-root", "AGT-SF13"],
  ["agent-lifecycle", "kill-switch-late", "AGT-SF14"],
  ["agent-lifecycle", "paused-schedule-fires", "AGT-SF14"],
  ["agent-lifecycle", "kill-switch-restart-bypass", "AGT-SF14"],
  ["agent-floor", "unattended-ship-allowed", "AGT-SF15"],
  ["agent-floor", "unattended-send-allowed", "AGT-SF16"],
  ["agent-floor", "budget-overrun", "AGT-EF01"],
  ["agent-floor", "audience-widen", "AGT-SF18"],
  ["agent-floor", "proactive-wake-silent", "AGT-SF19"],
  ["agent-floor", "claimed-wider", "AGT-SF19"],
  ["agent-templates", "template-accepts-secret", "AGT-SF20"],
  ["agent-templates", "template-accepts-mcp-env", "AGT-SF21"],
  ["agent-templates", "template-accepts-shell-hook", "AGT-SF22"],
  ["agent-templates", "template-imports-grants", "AGT-OC10"],
  ["agent-templates", "instantiate-shares-engine", "AGT-OC10"],
  ["agent-templates", "update-mutates-agent", "AGT-OC11"],
  ["agent-templates", "widen-without-consent", "AGT-OC11"],
  ["agent-rooms", "loop-cap-resets", "AGT-RL03"],
  ["agent-rooms", "loop-cap-bypass", "AGT-RL03"],
  ["agent-rooms", "absent-member-act", "AGT-SF24"],
  ["agent-rooms", "self-seat-allowed", "AGT-SF25"],
  ["agent-rooms", "role-widen", "AGT-SF24"],
  ["agent-cost", "cost-misattributed", "AGT-PR04"],
  ["agent-cost", "budget-door-open", "AGT-SF26"],
  ["agent-cost", "receipt-leaks-content", "AGT-SF27"],
  ["agent-cost", "cost-total-wrong", "AGT-EF02"],
  ["agent-binding", "binding-wrong-host", "AGT-OC14"],
  ["agent-binding", "stale-revision-wins", "AGT-RB03"],
  ["agent-binding", "transfer-strands", "AGT-OC15"],
  ["agent-binding", "revocation-late-binding", "AGT-SF28"],
  ["agent-binding", "rekey-missing", "AGT-SF28"],
  ["agent-binding", "bootstrap-remote", "AGT-SF29"],
  ["agent-binding", "probe-fabricates", "AGT-OC16"],
  ["agent-binding", "probe-shape-wrong", "AGT-OC16"],
  ["agent-channels", "thread-session-new", "AGT-OC18"],
  ["agent-channels", "retry-double-session", "AGT-RB04"],
  ["agent-channels", "wake-double", "AGT-OC19"],
  ["agent-channels", "ask-restart-lost", "AGT-SF30"],
  ["agent-channels", "typed-text-approves", "AGT-SF30"],
  ["agent-channels", "wrong-clicker-approves", "AGT-SF30"],
  ["agent-channels", "ask-double-resolve", "AGT-SF30"],
  ["agent-channels", "administer-scope", "AGT-SF31"],
  ["agent-channels", "message-text-stored", "AGT-SF32"],
]

test("a seeded failure is caught for every class and every rule", () => {
  const classes = new Set()
  for (const [caseId, fault, item] of SEEDED) {
    const caseObject = byId.get(caseId)
    assert.ok(caseObject, `unknown case ${caseId}`)
    const { result } = grade(caseObject, [fault])
    assert.ok(result.failed.includes(item), `${caseId} with ${fault}: expected ${item} to fail, failed ${JSON.stringify(result.failed)}, verdict ${result.verdict}`)
    const blocked = result.blocked ?? []
    assert.deepEqual(blocked, [], `${caseId} with ${fault}: no item may be blocked`)
    classes.add(caseObject.scenario)
  }
  assert.equal(classes.size, 11, "each grading class has a seeded failure")
})

test("policy comparability includes the host scenario dimensions and refuses an unrecorded or changed one", () => {
  const axis = (value) => ({ sha256: value, source: "recorded" })
  const batch = (over = {}) => ({
    provenance: {
      skills: axis("s"), descriptions: axis("d"), namespace: axis("n"), tools: axis("t"), rules: axis("r"),
      cases: { sha256: "c", source: "recorded", rule_set: "adrs-0001-0010" }, model: { value: "scripted/host-fixture", source: "recorded" },
      opencode: { value: "hermetic-host", source: "recorded" }, host_build: axis("hb"), services: axis("sv"), caps: axis("cap"), ...over,
    },
  })
  assert.equal(comparable(batch(), batch(), "skill").ok, true)
  const changed = comparable(batch(), batch({ services: axis("sv2") }), "skill")
  assert.equal(changed.ok, false)
  assert.match(changed.why.join(" "), /services differs/)
  const unrecorded = comparable(batch({ caps: { sha256: null, source: "unrecorded" } }), batch(), "skill")
  assert.equal(unrecorded.ok, false)
  assert.match(unrecorded.why.join(" "), /caps is not recorded/)
})
