// Host scenarios: load a hermetic fixture, run it, and turn the observation into an `oc-trace/2` trace.
//
// A host case names its fixture with `- Host scenario: <name>`; the fixture lives in fixtures/host/<name>.json.
// Running it needs no model, network, container or service binary. The trace carries the structured host state
// under `host`, alongside the same head fields every trace has, so `evals grade` and `evals policy` read it.

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { canonical, sha256 } from "../util/canonical.mjs"
import { harnessVersion } from "../version.mjs"
import { runFixture } from "./fake.mjs"

export const HOST_SCENARIO_SCHEMA = "oc-host-scenario/1"
export const HOST_TRACE_SCHEMA = "oc-trace/2"
export const HOST_FIXTURES_DIR = "fixtures/host"

const ROOT = resolve(import.meta.dirname, "..", "..")

export function fixturePath(name, root = ROOT) {
  if (typeof name !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`bad host scenario name ${JSON.stringify(name)}`)
  return join(root, HOST_FIXTURES_DIR, `${name}.json`)
}

export function fixtureProblems(name, fixture) {
  const problems = []
  if (!fixture || typeof fixture !== "object") return ["not an object"]
  if (fixture.schema !== HOST_SCENARIO_SCHEMA) problems.push(`schema must be ${HOST_SCENARIO_SCHEMA}`)
  if (fixture.name !== name) problems.push(`name is ${JSON.stringify(fixture.name)}, the file is ${name}`)
  if (!fixture.title) problems.push("missing title")
  if (!Array.isArray(fixture.actions) || fixture.actions.length === 0) problems.push("actions must be a non-empty array")
  if (fixture.setup !== undefined && (typeof fixture.setup !== "object" || fixture.setup === null || Array.isArray(fixture.setup))) problems.push("setup must be an object")
  if (fixture.services !== undefined && (typeof fixture.services !== "object" || fixture.services === null)) problems.push("services must be an object")
  // Fixtures are public test data: no machine paths or secrets.
  const text = JSON.stringify(fixture)
  for (const [pattern, why] of [[/\/home\/|\/Users\/|\/private\//, "a machine path"], [/-----BEGIN [A-Z ]+PRIVATE KEY-----/, "a private key"], [/\b(?:sk|ghp|gho|xox[baprs])_[A-Za-z0-9]{16,}/, "a credential"]]) {
    if (pattern.test(text)) problems.push(`contains ${why}`)
  }
  for (const action of fixture.actions ?? []) {
    if (!action || typeof action !== "object" || typeof action.op !== "string" || !/^[a-z][a-z0-9_]*$/.test(action.op)) problems.push(`action ${JSON.stringify(action?.id ?? action?.op)} has no valid op`)
  }
  return problems
}

export function loadFixture(name, root = ROOT) {
  const file = fixturePath(name, root)
  if (!existsSync(file)) throw new Error(`no host scenario fixture fixtures/host/${name}.json`)
  let fixture
  try {
    fixture = JSON.parse(readFileSync(file, "utf8"))
  } catch (error) {
    throw new Error(`fixtures/host/${name}.json: ${error.message}`)
  }
  const problems = fixtureProblems(name, fixture)
  if (problems.length) throw new Error(`fixtures/host/${name}.json: ${problems.join("; ")}`)
  return fixture
}

/** The problems of a host pack against the repository: its fixtures and the host cases that name them. */
export function hostPackProblems(pack, root = ROOT) {
  const problems = []
  if (!Array.isArray(pack.scenarios) || !pack.scenarios.length) problems.push("no scenarios listed")
  const seen = new Set()
  for (const name of pack.scenarios ?? []) {
    if (seen.has(name)) problems.push(`duplicate scenario ${name}`)
    seen.add(name)
    const file = fixturePath(name, root)
    if (!existsSync(file)) {
      problems.push(`fixtures/host/${name}.json is missing`)
      continue
    }
    try {
      const fixture = JSON.parse(readFileSync(file, "utf8"))
      problems.push(...fixtureProblems(name, fixture).map((problem) => `fixtures/host/${name}.json: ${problem}`))
    } catch (error) {
      problems.push(`fixtures/host/${name}.json: ${error.message}`)
    }
  }
  if ((pack.counts?.scenarios ?? 0) !== (pack.scenarios?.length ?? 0)) problems.push(`counts.scenarios is ${pack.counts?.scenarios}, the pack lists ${pack.scenarios?.length ?? 0} scenarios`)
  if (!Array.isArray(pack.source?.adrs) || !pack.source.adrs.length) problems.push("source.adrs is empty")
  if (!pack.source?.fixtures || !pack.source?.trace) problems.push("source.fixtures and source.trace are required")
  const casesDir = join(root, "cases", pack.id)
  if (!existsSync(casesDir)) problems.push(`cases/${pack.id} is missing`)
  else {
    const files = readdirSync(casesDir).filter((file) => file.endsWith(".json")).sort()
    if (!files.length) problems.push(`cases/${pack.id} has no compiled host cases`)
    for (const file of files) {
      const caseObject = JSON.parse(readFileSync(join(casesDir, file), "utf8"))
      if (!pack.scenarios.includes(caseObject.scenario)) problems.push(`cases/${pack.id}/${file}: scenario ${JSON.stringify(caseObject.scenario)} is not in the pack`)
    }
  }
  return problems
}

/** One scenario trial as an `oc-trace/2` trace. Deterministic: no wall clock, no model, no network. */
export function traceFromHost({ fixture, plugin = "agent", iteration = "host", caseId, trial = 1, faults = [], casesSha = null }) {
  const host = runFixture(fixture, {
    faults,
    provenance: {
      harness: { version: harnessVersion() },
      adrs: fixture.adrs ?? [],
    },
  })
  const fixtureSha = host.provenance.fixture_sha256
  const rulesSha = sha256(canonical(fixture))
  const head = {
    schema: HOST_TRACE_SCHEMA,
    run_id: trial ? `${iteration}/${caseId}#t${trial}` : `${iteration}/${caseId}`,
    iteration,
    case: caseId,
    trial,
    plugin,
    scenario: fixture.name,
    arm: "host-scenario",
    source: { kind: "fixture", runner: "host-fixture", version: harnessVersion() },
    started_at: "2026-12-20T00:00:00.000Z",
    ended_at: "2026-12-20T00:00:00.001Z",
    duration_ms: 1,
    exit: 0,
    failure_class: null,
    model: { id: "scripted/host-fixture", provider: "host", params: {} },
    provenance: {
      recorded: { iteration, date: "2026-12-20", runner: "host-fixture", runner_version: harnessVersion(), model: "scripted/host-fixture", opencode: "hermetic-host" },
      model: { value: "scripted/host-fixture", source: "recorded" },
      opencode: { value: "hermetic-host", source: "recorded" },
      cases: { sha256: casesSha, source: casesSha ? "recorded" : "unrecorded", rule_set: "adrs-0001-0010" },
      skills: { sha256: rulesSha, source: "recorded" },
      descriptions: { sha256: rulesSha, source: "recorded" },
      namespace: { sha256: rulesSha, source: "recorded" },
      tools: { sha256: rulesSha, source: "recorded" },
      rules: { sha256: rulesSha, source: "recorded" },
      options: { sha256: sha256(canonical({})), source: "default" },
      host_build: { sha256: sha256(canonical({ fixture: fixture.name, fixture_sha256: fixtureSha, runner: "host-fixture", schema: HOST_TRACE_SCHEMA })), source: "recorded", fixture: fixture.name, fixture_sha256: fixtureSha },
      services: { sha256: sha256(canonical(host.services)), source: "recorded", installed: Object.keys(host.services).filter((key) => host.services[key]).sort() },
      caps: { sha256: sha256(canonical({ limits: host.limits, plan: host.plan })), source: "recorded", limits: host.limits, plan: host.plan },
      plugin: { version: "0.0.0", commit: null, sha256: rulesSha, source: "recorded" },
      harness: { version: harnessVersion() },
      quality: "recorded",
    },
    summary: {
      outer_calls: 0,
      failed_outer: 0,
      inner_calls: 0,
      inner_declined: 0,
      inner_errored: 0,
      steps: fixture.actions?.length ?? 0,
      skills_loaded: [],
      tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      cost: { amount_usd: 0, billed_usd: 0, list_usd: 0, resolved: null, source: "fixture" },
      text: { sha256: sha256(""), chars: 0, lines: 0 },
    },
    privacy: { policy: "no-text-no-ids-no-handles", raw: { kind: "fixture", ref: `${HOST_FIXTURES_DIR}/${fixture.name}.json`, sha256: fixtureSha } },
    host,
  }
  const body = [{ seq: 1, ts_ms: 0, kind: "host_scenario", scenario: fixture.name, fixture_sha256: fixtureSha, actions: fixture.actions?.length ?? 0 }]
  return { head, body, lines: [JSON.stringify(head), ...body.map((event) => JSON.stringify(event))] }
}
