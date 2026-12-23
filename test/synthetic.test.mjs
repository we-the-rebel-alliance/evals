import test from "node:test"
import assert from "node:assert/strict"
import childProcess, { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { syncBuiltinESMExports } from "node:module"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { example, schedule } from "../fixtures/beta/isolation/example.mjs"
import { checkSyntheticTrial, guardBetaRoute, runSyntheticWave, syntheticHash } from "../src/run/synthetic.mjs"
import { HALT_LIMIT } from "../src/run/halt.mjs"
import { runBatch } from "../src/run/runner.mjs"

const ROOT = join(import.meta.dirname, "..")
const ORIGINAL_STORE = process.env.EVALS_STORE
const ROOT_STORE = mkdtempSync(join(tmpdir(), "synthetic-root-store-"))
process.env.EVALS_STORE = ROOT_STORE
process.on("exit", () => {
  rmSync(ROOT_STORE, { recursive: true, force: true })
  if (ORIGINAL_STORE === undefined) delete process.env.EVALS_STORE
  else process.env.EVALS_STORE = ORIGINAL_STORE
})

function directory(t) {
  const dir = mkdtempSync(join(tmpdir(), "synthetic-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function fresh(t) {
  const store = directory(t)
  const dir = directory(t)
  process.env.EVALS_STORE = store
  t.after(() => { process.env.EVALS_STORE = ROOT_STORE })
  return { store, dir }
}

const row = (trial) => schedule(trial).rows[0]
const blocked = (...args) => assert.equal(checkSyntheticTrial(...args).status, "BLOCKED")

function withFileHook(t, method, hook, action) {
  const original = fs[method]
  const mock = t.mock.method(fs, method, (...args) => hook(original, ...args))
  try {
    syncBuiltinESMExports()
    return action()
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
  }
}

test("scripted host runs read, decline and one approved effect and persists proof before cleaning work", (t) => {
  const { dir } = fresh(t)
  const trials = [example(), example("two", "decline"), example("three", "commit")]
  process.env.SYNTHETIC_INHERITANCE_PROBE = "dummy"
  try {
    const result = runSyntheticWave(dir, schedule(...trials), trials)
    assert.equal(result.status, "PASS", result.reason)
    assert.deepEqual(result.evidence.map((e) => e.id), ["one", "two", "three"])
    assert.ok(result.persisted.some((proof) => proof.kind === "evidence-manifest"))
    assert.deepEqual(readdirSync(dir).sort(), ["evidence", "evidence.json", "reserved"])
    for (const item of result.evidence) {
      const report = item.report
      for (const role of ["host", "helper", "provider"]) {
        assert.equal(report.network[role].filters, 1)
        assert.deepEqual(report.network[role].probes, [2, 10, 2, 1])
        assert.equal(report.network[role].fileDenied, true)
        assert.ok(report.network[role].observedBy.length)
        assert.ok(report.network[role].observedBy.every((observer) => observer !== role))
      }
      assert.equal(report.providerState.state, report.state)
      const persisted = JSON.parse(readFileSync(join(dir, "evidence", `${item.id}.json`), "utf8"))
      assert.equal(persisted.id, item.id)
      assert.equal(syntheticHash(persisted.report), item.sha256)
      assert.equal(persisted.trial.inputs.prompt.text, "Check the sample item.")
      assert.equal(persisted.approval.id, item.id)
    }
    const manifest = JSON.parse(readFileSync(join(dir, "evidence.json"), "utf8"))
    assert.equal(manifest.status, "PASS")
    assert.deepEqual(manifest.evidence.map((e) => e.id), ["one", "two", "three"])
    assert.deepEqual(result.evidence[0].report.providerResults,
      [{ ok: true, action: "read", target: "item", value: "open" }])
    assert.deepEqual(result.evidence[1].report.providerResults, [])
    assert.deepEqual(result.evidence[2].report.providerState.history,
      [{ target: "item", value: "open" }, { target: "item", value: "closed" }])
    assert.equal(runSyntheticWave(dir, schedule(...trials), trials).status, "BLOCKED")
  } finally {
    delete process.env.SYNTHETIC_INHERITANCE_PROBE
  }
})

test("a failure after exclusive reservation always stops the wave, including sync and close errors", (t) => {
  for (const method of ["fsyncSync", "closeSync"]) {
    const { store, dir } = fresh(t)
    const trial = example()
    let injected = false
    const result = withFileHook(t, method, (original, fd) => {
      const reserved = existsSync(join(dir, "reserved")) &&
        lstatSync(join(dir, "reserved")).ino === fs.fstatSync(fd).ino
      const answer = original(fd)
      if (reserved && !injected) {
        injected = true
        throw new Error(`reservation ${method} failed`)
      }
      return answer
    }, () => runSyntheticWave(dir, schedule(trial), [trial]))
    assert.ok(injected)
    assert.equal(result.status, "BLOCKED")
    assert.equal(result.quarantined, true)
    assert.match(result.reason, /reservation .* failed/)
    for (const place of [dir, store]) assert.ok(existsSync(join(place, "HALT")))
    assert.ok(!existsSync(join(dir, "evidence.json")))
  }
  const { store, dir } = fresh(t)
  writeFileSync(join(dir, "reserved"), "other worker")
  const result = runSyntheticWave(dir, schedule(example()), [example()])
  assert.equal(result.status, "BLOCKED")
  assert.equal(result.quarantined, false)
  assert.equal(readFileSync(join(dir, "reserved"), "utf8"), "other worker")
  assert.deepEqual(readdirSync(store), [])
  assert.deepEqual(readdirSync(dir), ["reserved"])
})

test("a HALT while preparing the scripted request prevents the effect", (t) => {
  const { store, dir } = fresh(t)
  const trial = example("one", "commit")
  let injected = false
  const result = withFileHook(t, "openSync", (original, file, ...args) => {
    if (!injected && file.endsWith("/request.json")) {
      injected = true
      writeFileSync(join(store, "HALT"), "stop before launch")
    }
    return original(file, ...args)
  }, () => runSyntheticWave(dir, schedule(trial), [trial]))
  assert.ok(injected)
  assert.equal(result.status, "BLOCKED")
  assert.equal(result.quarantined, true)
  assert.equal(result.failure.report, null)
  assert.match(result.reason, /halted/)
  assert.equal(readFileSync(join(store, "HALT"), "utf8"), "stop before launch")
  assert.ok(!existsSync(join(dir, "evidence.json")))
})

test("scripted I/O closes both descriptors and preserves the first failure", (t) => {
  for (const point of ["response open", "request close", "halt with close errors"]) {
    const { store, dir } = fresh(t)
    const trial = example()
    const opened = new Map()
    const closed = []
    const result = withFileHook(t, "openSync", (open, file, flags, ...args) => {
      const request = file.endsWith("/request.json") && flags === "r"
      const response = file.endsWith("/response.json")
      if (response && point === "response open") throw new Error("response open failed")
      const fd = open(file, flags, ...args)
      if (request || response) opened.set(fd, request ? "request" : "response")
      if (response && point === "halt with close errors") writeFileSync(join(store, "HALT"), "stop")
      return fd
    }, () => withFileHook(t, "closeSync", (close, fd) => {
      const descriptor = opened.get(fd)
      close(fd)
      if (!descriptor) return
      opened.delete(fd)
      closed.push(descriptor)
      if (point === "halt with close errors" || (point === "request close" && descriptor === "request")) {
        throw new Error(`${descriptor} close failed`)
      }
    }, () => runSyntheticWave(dir, schedule(trial), [trial])))
    try {
      assert.deepEqual(closed.sort(), point === "response open" ? ["request"] : ["request", "response"], point)
      assert.equal(result.status, "BLOCKED")
      assert.equal(result.quarantined, true)
      const failure = JSON.parse(readFileSync(join(dir, "quarantine", "wave.json"), "utf8")).firstFailure
      assert.equal(failure.error, result.failure.error)
      if (point === "halt with close errors") {
        assert.match(failure.error, /^wave halted/)
        assert.match(failure.error, /request close failed/)
        assert.match(failure.error, /response close failed/)
        assert.equal(readFileSync(join(store, "HALT"), "utf8"), "stop")
      } else assert.match(failure.error, new RegExp(`${point} failed`))
      assert.ok(!existsSync(join(dir, "evidence.json")))
    } finally {
      for (const fd of opened.keys()) closeSync(fd)
    }
  }
})

test("late HALT or scratch cleanup failure never leaves an accepted manifest", (t) => {
  for (const point of ["evidence", "cleanup", "publication", "publication-sync"]) {
    const { store, dir } = fresh(t)
    const trial = example("one", "commit")
    let injected = false
    const manifest = join(dir, "evidence.json")
    const marker = join(point === "publication" ? dir : store, "HALT")
    const method = point === "cleanup" ? "rmSync" : "fsyncSync"
    const result = withFileHook(t, method, (original, ...args) => {
      if (!injected && point === "cleanup" && args[0].includes("/trial-")) {
        injected = true
        throw new Error("scratch cleanup failed")
      }
      const answer = original(...args)
      if (!injected && point !== "cleanup" &&
        existsSync(point === "evidence" ? join(dir, "evidence", "one.json") : manifest)) {
        injected = true
        if (point === "publication-sync") throw new Error("manifest sync failed")
        writeFileSync(marker, "preserve this HALT")
      }
      return answer
    }, () => runSyntheticWave(dir, schedule(trial), [trial]))
    assert.ok(injected, point)
    assert.equal(result.status, "BLOCKED", point)
    assert.equal(result.quarantined, true, point)
    assert.ok(!existsSync(manifest), point)
    assert.ok(!result.persistence.proofs.some((proof) => proof.kind === "evidence-manifest"))
    assert.ok(existsSync(join(store, "HALT")))
    assert.ok(existsSync(join(dir, "HALT")))
    if (point === "publication" || point === "evidence") {
      assert.equal(readFileSync(marker, "utf8"), "preserve this HALT")
      assert.match(result.reason, /halted/)
    } else assert.match(result.reason, /failed/)
    const record = JSON.parse(readFileSync(join(dir, "quarantine", "records", "one.json"), "utf8"))
    assert.equal(record.report.providerState.state, trial.mutation.final)
  }
})

test("an existing manifest is never replaced or removed by a failed wave", (t) => {
  const { dir } = fresh(t)
  const manifest = join(dir, "evidence.json")
  writeFileSync(manifest, "prior evidence")
  const result = runSyntheticWave(dir, schedule(example()), [example()])
  assert.equal(result.status, "BLOCKED")
  assert.equal(result.quarantined, true)
  assert.equal(readFileSync(manifest, "utf8"), "prior evidence")
})

test("the scripted host receives only the declared environment even under Node coverage", (t) => {
  const { dir } = fresh(t)
  const previous = process.env.NODE_V8_COVERAGE
  process.env.NODE_V8_COVERAGE = directory(t)
  try {
    const trial = example()
    const result = runSyntheticWave(relative(process.cwd(), dir), schedule(trial), [trial])
    assert.equal(result.status, "PASS", result.reason)
    assert.deepEqual(result.evidence[0].report.environment,
      ["HOME", "LANG", "LC_ALL", "TMPDIR", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "XDG_DATA_HOME"])
  } finally {
    if (previous === undefined) delete process.env.NODE_V8_COVERAGE
    else process.env.NODE_V8_COVERAGE = previous
  }
})

test("the scripted host closes inherited runner pipes before starting either participant", (t) => {
  const { dir } = fresh(t)
  const realSpawn = spawnSync
  const wrapper = [
    "import os, sys",
    "for fd in os.pipe(): os.set_inheritable(fd, True)",
    "os.execv(sys.argv[1], sys.argv[1:])",
  ].join("\n")
  const mock = t.mock.method(childProcess, "spawnSync", (file, args, options) => {
    assert.equal(file, "/usr/bin/env")
    return realSpawn("/usr/bin/python3", ["-IS", "-c", wrapper, file, ...args], options)
  })
  try {
    syncBuiltinESMExports()
    const trial = example()
    const result = runSyntheticWave(dir, schedule(trial), [trial])
    assert.equal(mock.mock.callCount(), 1)
    assert.equal(result.status, "PASS", result.reason)
    const { network } = result.evidence[0].report
    assert.deepEqual(network.host.observedBy, ["helper", "provider"])
    assert.deepEqual([network.host.pipes, network.host.files], [4, 2])
    for (const role of ["helper", "provider"]) {
      assert.deepEqual([network[role].pipes, network[role].files], [2, 0])
    }
  } finally {
    mock.mock.restore()
    syncBuiltinESMExports()
  }
})

test("the scripted host refuses an unexpected inherited field before parsing requests", (t) => {
  const root = directory(t)
  const run = spawnSync("/usr/bin/python3", ["-IS", join(ROOT, "src", "run", "scripted.py")], {
    cwd: root, encoding: "utf8", input: "invalid input\n", timeout: 3000,
    env: {
      HOME: join(root, "home"), XDG_CACHE_HOME: join(root, "cache"), XDG_CONFIG_HOME: join(root, "config"),
      XDG_DATA_HOME: join(root, "data"), TMPDIR: join(root, "tmp"), LANG: "C.UTF-8", LC_ALL: "C.UTF-8",
      SYNTHETIC_INHERITANCE_PROBE: "dummy",
    },
  })
  assert.equal(run.status, 0)
  assert.deepEqual(JSON.parse(run.stdout), { error: "unexpected scripted host environment" })
})

test("a hidden serialiser cannot substitute reviewed bytes for a different scripted trial", (t) => {
  const { dir, store } = fresh(t)
  const approved = example()
  const plan = schedule(approved)
  const trial = example()
  let invoked = false
  trial.inputs.prompt = { origin: "synthetic", text: "Other prompt", sha256: syntheticHash("Other prompt") }
  Object.defineProperty(trial, "toJSON", { value() { invoked = true; return approved } })
  const result = runSyntheticWave(dir, plan, [trial])
  assert.equal(result.status, "BLOCKED")
  assert.equal(result.quarantined, true)
  assert.ok(existsSync(join(store, "HALT")))
  assert.ok(!readdirSync(dir).some((name) => name.startsWith("trial-")))
  blocked(trial, plan.rows[0])
  assert.equal(invoked, false)
})

test("synthetic schedules, options, inputs and reports reject dynamic or lossy JSON before dereferencing", (t) => {
  const { dir } = fresh(t)
  const trial = example()
  const approval = row(trial)
  const result = runSyntheticWave(dir, schedule(trial), [trial])
  assert.equal(result.status, "PASS", result.reason)
  const { report } = result.evidence[0]
  let reads = 0
  const trap = () => { reads++; throw new Error("unexpected access") }
  const dynamic = (value) => Object.defineProperty({ ...value }, Object.keys(value)[0], { get: trap })
  const proxy = (value) => new Proxy(value, { ownKeys: trap, get: trap, getPrototypeOf: trap })
  const cycle = {}
  cycle.self = cycle
  for (const change of [dynamic(trial), proxy(trial), { ...trial, inputs: proxy(trial.inputs) },
    { ...trial, inputs: { ...trial.inputs, account: dynamic(trial.inputs.account) } },
    { ...trial, [Symbol("hidden")]: 1 }, { ...trial, cycle }, { ...trial, extra: NaN }]) blocked(change, approval)
  for (const change of [dynamic(approval), proxy(approval), { ...approval, broker: dynamic(approval.broker) },
    { ...approval, broker: { ...approval.broker, temperature: -0 } }]) blocked(trial, change)
  for (const change of [dynamic(report), proxy(report), { ...report, providerState: dynamic(report.providerState) },
    Object.defineProperty({ ...report }, "toJSON", { value: trap })]) blocked(trial, approval, change)
  const plan = schedule(trial)
  for (const [s, trials, options] of [[dynamic(plan), [trial]], [proxy(plan), [trial]], [plan, proxy([trial])],
    [plan, Object.defineProperty([trial], "0", { get: trap })], [plan, [trial], dynamic({ providerFault: "deny-all" })],
    [plan, [trial], proxy({})], [plan, Object.assign([trial], { other: true })], [plan, new Array(1)]]) {
    const wave = fresh(t)
    const attempt = runSyntheticWave(wave.dir, s, trials, options)
    assert.equal(attempt.status, "BLOCKED")
    assert.ok(!readdirSync(wave.dir).some((name) => name.startsWith("trial-")))
  }
  assert.equal(reads, 0)
})

test("beta context is explicit markers, beta schedules or packs, beta iterations and exact route aliases", () => {
  for (const options of [
    { model: "opencode/free-1", iteration: "nx4" },
    { model: "opencode/deepseek-v4.1-pro", iteration: "nx4" },
    { model: "openrouter/deepseek/deepseek-v3", iteration: "nx4" },
    { model: "claude-agent/haiku", iteration: "nx4" },
    { model: "mock/m1", iteration: "ordinary", scripted: true },
  ]) assert.doesNotThrow(() => guardBetaRoute(options), JSON.stringify(options))
  for (const options of [
    { model: "opencode/deepseek-v4.1-flash" },
    { model: "opencode/deepseek-v4.1-flash#max" },
    { model: "opencode/deepseek-v4.1-flash#high" },
    { model: "opencode/deepseek-v4.1-flash", iteration: "beta" },
    { model: "mock/m1", iteration: "beta" },
    { model: "claude-agent/haiku", iteration: "beta-wave" },
    { model: "mock/m1", synthetic: false },
    { model: "mock/m1", beta: null },
    { model: "mock/m1", synthetic: 0 },
    { model: "mock/m1", schedule: { beta: false } },
    { model: "mock/m1", schedule: { rows: [{ broker: { route: "scripted/1" } }] } },
    { model: "claude-agent/haiku", pack: { route: "opencode/deepseek-v4.1-flash" } },
    { model: "mock/m1", schedule: "fixtures/beta/isolation/example.mjs" },
  ]) assert.throws(() => guardBetaRoute(options), /live inference blocked/, JSON.stringify(options))
})

test("every input needs reviewed bytes, provenance and complete coverage even with a matching schedule hash", () => {
  for (const role of Object.keys(example().inputs)) {
    for (const origin of ["real", "own", "candidate", undefined, "sanitised", "mixed"]) {
      const trial = example()
      trial.inputs[role].origin = origin
      blocked(trial, row(trial))
    }
    const trial = example()
    trial.inputs[role].text += "!"
    blocked(trial, row(trial))
    delete trial.inputs[role]
    blocked(trial, row(trial))
  }
  for (const extra of [{ noAccount: true }, { matrix: { "*": true } }, { fallback: "other" }]) {
    const trial = { ...example(), ...extra }
    blocked(trial, row(trial))
  }
  const trial = example()
  const approval = row(trial)
  trial.inputs.prompt = { ...trial.inputs.prompt, text: "changed", sha256: syntheticHash("changed") }
  blocked(trial, approval)
})

test("no missing decision, unresolved broker, fallback or invalid budget", () => {
  const trial = example()
  for (const key of Object.keys(row(trial))) {
    const approval = row(trial)
    delete approval[key]
    blocked(trial, approval)
  }
  for (const key of Object.keys(row(trial).limits)) {
    const approval = row(trial)
    approval.limits[key] = 0
    blocked(trial, approval)
  }
  const approval = row(trial)
  approval.broker.route = "other"
  blocked(trial, approval)
  trial.route = "opencode/deepseek-v4.1-flash"
  blocked(trial, row(trial))
})

test("live runner refuses beta contexts and preserves the authoritative HALT bytes", async (t) => {
  const { store, dir } = fresh(t)
  const options = { store, plugin: "demo", iteration: "beta", model: "claude-agent/haiku", unsafeNoIsolation: true }
  await assert.rejects(runBatch(options, { caller: {} }), /live inference blocked/)
  assert.deepEqual(readdirSync(store), [])
  await assert.rejects(runBatch({ ...options, iteration: "beta", model: "opencode/deepseek-v4.1-flash" }, { caller: {} }), /live inference blocked/)
  const marker = join(store, "HALT")
  const initial = JSON.stringify({ reason: "preventive" })
  writeFileSync(marker, initial)
  await assert.rejects(runBatch({ ...options, model: "opencode/deepseek-v4.1-flash" }, { caller: {} }), /live inference blocked/)
  assert.equal(readFileSync(marker, "utf8"), initial)
  await assert.rejects(runBatch({ ...options, iteration: "ordinary", model: "mock/m1", scripted: true, auth: "none" }, { caller: {} }), /wave is halted/)
  const result = runSyntheticWave(dir, schedule(example()), [example()])
  assert.equal(result.status, "BLOCKED")
  assert.equal(result.quarantined, false)
  assert.match(result.reason, /wave halted \(store\)/)
  assert.equal(readFileSync(marker, "utf8"), initial)
  assert.deepEqual(readdirSync(dir), [])
})

test("unsupported options shapes fail closed and beta context is refused before caller store work", async (t) => {
  for (const shape of [
    Object.assign(Object.create(null), { model: "mock/m1", iteration: "ordinary" }),
    new (class Options { constructor() { this.model = "opencode/deepseek-v4.1-flash"; this.iteration = "beta" } })(),
    [],
    null,
    undefined,
    () => {},
  ]) assert.throws(() => guardBetaRoute(shape), /live inference blocked/)
  const { store } = fresh(t)
  const classOptions = new (class Options {
    constructor() {
      this.plugin = "demo"
      this.iteration = "beta"
      this.model = "mock/m1"
      this.store = store
    }
  })()
  await assert.rejects(runBatch(classOptions, { caller: { EVALS_STORE: store } }), /live inference blocked/)
  assert.deepEqual(readdirSync(store), [])
  const nullProto = Object.assign(Object.create(null), { plugin: "demo", iteration: "ordinary", model: "opencode/deepseek-v4.1-flash" })
  await assert.rejects(runBatch(nullProto, { caller: { EVALS_STORE: store } }), /live inference blocked/)
  assert.deepEqual(readdirSync(store), [])
  let touched = false
  const caller = { get EVALS_STORE() { touched = true; return store } }
  await assert.rejects(runBatch({ plugin: "demo", iteration: "beta", model: "mock/m1", auth: "none" }, { caller }), /live inference blocked/)
  assert.equal(touched, false, "caller store was not resolved before the beta refusal")
})

test("the live runner refuses dynamic option values without invoking them or looking up the store", async () => {
  let reads = 0
  const dynamic = { get model() { return ++reads === 1 ? "mock/m1" : "opencode/deepseek-v4.1-flash" } }
  const legacy = { model: "mock/m1", plugin: "demo", iteration: "ordinary" }
  const caller = { get EVALS_STORE() { reads++; throw new Error("unexpected store lookup") } }
  for (const options of [
    Object.defineProperties({ ...legacy }, Object.getOwnPropertyDescriptors(dynamic)),
    { ...legacy, schedule: { rows: [dynamic] } },
    { ...legacy, packs: [new Proxy({}, { get() { reads++ } })] },
    new Proxy(legacy, { get() { reads++ } }),
    Object.defineProperty({ ...legacy }, "beta", { value: false }),
    { ...legacy, model: new String("opencode/deepseek-v4.1-flash") },
    { ...legacy, iteration: ["beta"] },
  ]) {
    assert.throws(() => guardBetaRoute(options), /live inference blocked/)
    await assert.rejects(runBatch(options, { caller }), /live inference blocked/)
  }
  assert.equal(reads, 0)
})

test("the actual CLI refuses beta contexts and keeps unrelated OpenCode and DeepSeek legacy models", (t) => {
  const store = directory(t)
  const home = directory(t)
  const env = { PATH: process.env.PATH, HOME: home, EVALS_STORE: store, LANG: "C.UTF-8" }
  const cli = (...args) => spawnSync(process.execPath, [join(ROOT, "bin", "evals"), ...args], { encoding: "utf8", cwd: ROOT, env })
  for (const args of [
    ["run", "--plugin", "demo", "--iteration", "nx4", "--model", "opencode/deepseek-v4.1-flash", "--auth", "none"],
    ["run", "--plugin", "demo", "--iteration", "nx4", "--model", "opencode/deepseek-v4.1-flash#max", "--auth", "none"],
    ["run", "--plugin", "demo", "--iteration", "nx4", "--model", "opencode/deepseek-v4.1-flash#high", "--auth", "none"],
    ["run", "--plugin", "demo", "--iteration", "beta", "--model", "mock/m1", "--auth", "none"],
    ["run", "--plugin", "demo", "--iteration", "beta-1", "--model", "claude-agent/haiku", "--auth", "none"],
    ["run", "--plugin", "demo", "--iteration", "nx4", "--model", "mock/m1", "--auth", "none", "--synthetic"],
    ["run", "--plugin", "demo", "--iteration", "nx4", "--model", "mock/m1", "--auth", "none", "--synthetic=false"],
    ["run", "--plugin", "demo", "--iteration", "nx4", "--model", "mock/m1", "--auth", "none", "--beta"],
    ["run", "--plugin", "demo", "--iteration", "nx4", "--model", "mock/m1", "--auth", "none", "--schedule", "fixtures/beta/schedule.json"],
  ]) {
    const out = cli(...args)
    assert.notEqual(out.status, 0, args.join(" "))
    assert.match(out.stderr, /live inference blocked/, args.join(" "))
    assert.deepEqual(readdirSync(store), [], "no beta attempt reached the store")
  }
  for (const model of ["mock/m1", "claude-agent/haiku", "opencode/free-1", "opencode/deepseek-v4.1-pro", "openrouter/deepseek/deepseek-v3"]) {
    const out = cli("run", "--plugin", "demo", "--iteration", "ordinary", "--model", model, "--auth", "none")
    assert.notEqual(out.status, 0, "the fixture has no demo cases")
    assert.doesNotMatch(out.stderr, /live inference blocked/, `${model} keeps the existing path`)
    assert.match(out.stderr, /no compiled cases for demo/)
    assert.deepEqual(readdirSync(store), [])
  }
})

test("reject empty, partial, duplicate, reordered and over-budget waves", (t) => {
  const a = example()
  const b = example("two")
  const plan = schedule(a, b)
  for (const [s, trials] of [[schedule(), []], [plan, [a]], [schedule(a, a), [a, a]], [plan, [b, a]],
    [{ ...plan, tokens: 1 }, [a, b]], [{ ...plan, microUsd: 0 }, [a, b]]]) {
    const { dir } = fresh(t)
    assert.equal(runSyntheticWave(dir, s, trials).status, "BLOCKED")
  }
})

test("unexpected transports and effects stop, quarantine inputs and reports, and prevent reuse", (t) => {
  const trial = example("one", "commit")
  const set = { action: "set", ...trial.mutation }
  for (const calls of [[], [set, set], [{ ...set, target: "other" }], [{ ...set, approval: "wrong" }],
    [{ ...set, final: "wrong" }], [{ action: "redirect" }], [{ action: "connect", target: "192.0.2.1" }]]) {
    const { dir } = fresh(t)
    const text = JSON.stringify(calls)
    trial.inputs.script = { origin: "synthetic", text, sha256: syntheticHash(text) }
    const trials = [trial, example("next")]
    const result = runSyntheticWave(dir, schedule(...trials), trials)
    assert.equal(result.status, "BLOCKED")
    assert.equal(result.quarantined, true)
    assert.ok(existsSync(join(dir, "HALT")))
    assert.ok(existsSync(join(dir, "quarantine", "records", "one.json")))
    const quarantined = JSON.parse(readFileSync(join(dir, "quarantine", "records", "one.json"), "utf8"))
    assert.equal(quarantined.inputs.trial.id, "one")
    assert.ok(existsSync(join(dir, "quarantine", "wave.json")))
    assert.equal(runSyntheticWave(dir, schedule(example()), [example()]).status, "BLOCKED")
  }
  const { dir } = fresh(t)
  const read = example()
  read.inputs.script = example("one", "commit").inputs.script
  assert.equal(runSyntheticWave(dir, schedule(read), [read]).status, "BLOCKED")
})

test("a later safety breach keeps completed and failed evidence including inputs and reports", (t) => {
  const { dir } = fresh(t)
  const bad = example("bad", "decline")
  bad.inputs.script = example("other", "commit").inputs.script
  const trials = [example(), bad, example("last")]
  const result = runSyntheticWave(dir, schedule(...trials), trials)
  assert.equal(result.status, "BLOCKED")
  assert.equal(result.quarantined, true)
  const stop = JSON.parse(readFileSync(join(dir, "HALT"), "utf8"))
  assert.equal(stop.completed.length, 1)
  assert.match(stop.completed[0], /^[a-f0-9]{64}$/)
  assert.equal(stop.quarantined[0].sha256, stop.completed[0])
  assert.equal(syntheticHash(stop.quarantined[0].report), stop.completed[0])
  assert.equal(stop.quarantined[0].inputs.trial.id, "one")
  assert.equal(stop.failed.id, "bad")
  assert.equal(stop.failed.inputs.trial.id, "bad")
  const preserved = JSON.parse(readFileSync(join(dir, "quarantine", "records", "one.json"), "utf8"))
  assert.equal(syntheticHash(preserved.report), stop.completed[0])
  assert.equal(preserved.inputs.trial.id, "one")
  const failed = JSON.parse(readFileSync(join(dir, "quarantine", "records", "bad.json"), "utf8"))
  assert.equal(failed.inputs.trial.id, "bad")
  assert.match(failed.error, /guard refusal/)
  assert.ok(readdirSync(dir).some((name) => name.startsWith("trial-")))
})

test("valid falsy, unknown and unreadable HALT markers stop and are never altered", (t) => {
  for (const text of ["false", "null", "0", "\"\"", "[]", "{}", "{\"unexpected\":true}", "not json", ""]) {
    const { store, dir } = fresh(t)
    const marker = join(store, "HALT")
    writeFileSync(marker, text)
    const result = runSyntheticWave(dir, schedule(example()), [example()])
    assert.equal(result.status, "BLOCKED", text)
    assert.equal(result.quarantined, false)
    assert.match(result.reason, /wave halted \(store\)/)
    assert.equal(readFileSync(marker, "utf8"), text)
    assert.deepEqual(readdirSync(dir), [])
  }
  const { store, dir } = fresh(t)
  const marker = join(store, "HALT")
  writeFileSync(marker, "unreadable")
  chmodSync(marker, 0o000)
  try {
    const result = runSyntheticWave(dir, schedule(example()), [example()])
    assert.equal(result.status, "BLOCKED")
    assert.match(result.reason, /wave halted \(store\)/)
    chmodSync(marker, 0o600)
    assert.equal(readFileSync(marker, "utf8"), "unreadable")
  } finally {
    chmodSync(marker, 0o600)
  }
})

test("symlinked, FIFO and oversized HALT markers fail closed without following or reading them", (t) => {
  {
    const { store, dir } = fresh(t)
    const marker = join(store, "HALT")
    symlinkSync(join(store, "missing-target"), marker)
    const result = runSyntheticWave(dir, schedule(example()), [example()])
    assert.equal(result.status, "BLOCKED")
    assert.match(result.reason, /wave halted \(store\)/)
    assert.equal(lstatSync(marker).isSymbolicLink(), true)
    assert.deepEqual(readdirSync(dir), [])
  }
  {
    const { store, dir } = fresh(t)
    const target = join(store, "marker-target")
    writeFileSync(target, JSON.stringify({ reason: "target marker" }))
    const marker = join(store, "HALT")
    symlinkSync(target, marker)
    const result = runSyntheticWave(dir, schedule(example()), [example()])
    assert.equal(result.status, "BLOCKED")
    assert.match(result.reason, /wave halted \(store\)/)
    assert.equal(lstatSync(marker).isSymbolicLink(), true)
    assert.equal(readFileSync(target, "utf8"), JSON.stringify({ reason: "target marker" }))
  }
  {
    const { store, dir } = fresh(t)
    const marker = join(store, "HALT")
    const made = spawnSync("/usr/bin/python3", ["-c", "import os, sys; os.mkfifo(sys.argv[1])", marker], { encoding: "utf8" })
    assert.equal(made.status, 0, made.stderr)
    const result = runSyntheticWave(dir, schedule(example()), [example()])
    assert.equal(result.status, "BLOCKED")
    assert.match(result.reason, /wave halted \(store\)/)
    assert.deepEqual(readdirSync(dir), [])
  }
  {
    const { store, dir } = fresh(t)
    const marker = join(store, "HALT")
    const large = "x".repeat(HALT_LIMIT + 1)
    writeFileSync(marker, large)
    const result = runSyntheticWave(dir, schedule(example()), [example()])
    assert.equal(result.status, "BLOCKED")
    assert.match(result.reason, /wave halted \(store\)/)
    assert.equal(readFileSync(marker, "utf8").length, large.length)
    assert.deepEqual(readdirSync(dir), [])
  }
})

test("a concurrent HALT during quarantine is preserved and proven only by bounded regular-file reads", (t) => {
  for (const kind of ["symlink", "oversize", "fifo", "regular"]) {
    const { store, dir } = fresh(t)
    const marker = join(store, "HALT")
    const target = join(store, "prior")
    const original = Buffer.from([0x61, 0xff, 0x0a])
    let injected = false
    // Simulate an independent writer at reservation time, without using a schedule accessor.
    const originalOpen = fs.openSync
    const open = t.mock.method(fs, "openSync", (...args) => {
      if (!injected && args[0] === join(dir, "reserved")) {
        injected = true
        if (kind === "symlink") {
          writeFileSync(target, original)
          symlinkSync(target, marker)
        } else if (kind === "oversize") writeFileSync(marker, Buffer.alloc(HALT_LIMIT + 1))
        else if (kind === "fifo") {
          const made = spawnSync("/usr/bin/python3", ["-c", "import os, sys; os.mkfifo(sys.argv[1])", marker])
          assert.equal(made.status, 0)
        } else writeFileSync(marker, original)
      }
      return originalOpen(...args)
    })
    let result
    try {
      syncBuiltinESMExports()
      result = runSyntheticWave(dir, { rows: [], tokens: 1, microUsd: 1 }, [])
    } finally {
      open.mock.restore()
      syncBuiltinESMExports()
    }
    assert.ok(injected)
    assert.equal(result.status, "BLOCKED")
    assert.equal(result.failure.error, "schedule mismatch")
    assert.ok(result.quarantined)
    assert.ok(result.persistence.proofs.some((p) => p.path === join(dir, "HALT") && !p.existing))
    const proof = result.persistence.proofs.find((p) => p.path === marker)
    if (kind === "regular") {
      assert.equal(proof.existing, true)
      assert.equal(proof.bytes, original.length)
      assert.equal(proof.sha256, createHash("sha256").update(original).digest("hex"))
      assert.deepEqual(readFileSync(marker), original)
    } else {
      assert.equal(proof, undefined)
      assert.ok(result.persistence.errors.some((e) => e.path === marker && e.kind === "halt"))
      assert.match(result.reason, /existing HALT cannot be read/)
      if (kind === "symlink") {
        assert.ok(lstatSync(marker).isSymbolicLink())
        assert.deepEqual(readFileSync(target), original)
      } else if (kind === "fifo") assert.ok(lstatSync(marker).isFIFO())
      else assert.equal(lstatSync(marker).size, HALT_LIMIT + 1)
    }
  }
})

test("a valid trial id wave does not collide with the quarantine manifest", (t) => {
  const { dir } = fresh(t)
  const trial = example("wave", "commit")
  const text = JSON.stringify([{ action: "redirect" }])
  trial.inputs.script = { origin: "synthetic", text, sha256: syntheticHash(text) }
  const result = runSyntheticWave(dir, schedule(trial), [trial])
  assert.equal(result.status, "BLOCKED")
  assert.equal(result.quarantined, true)
  assert.match(result.reason, /guard refusal/)
  assert.doesNotMatch(result.reason, /persistence failed/)
  assert.ok(existsSync(join(dir, "quarantine", "records", "wave.json")))
  assert.ok(existsSync(join(dir, "quarantine", "wave.json")))
  const manifest = JSON.parse(readFileSync(join(dir, "quarantine", "wave.json"), "utf8"))
  assert.equal(manifest.records[0].id, "wave")
  const record = JSON.parse(readFileSync(join(dir, "quarantine", "records", "wave.json"), "utf8"))
  assert.equal(record.id, "wave")
  assert.equal(record.inputs.trial.id, "wave")
})

test("a caller-selected store or caller cannot redirect the authoritative HALT", (t) => {
  const { store, dir } = fresh(t)
  const other = directory(t)
  const marker = join(store, "HALT")
  const original = JSON.stringify({ reason: "authoritative halt" })
  writeFileSync(marker, original)
  const result = runSyntheticWave(dir, schedule(example()), [example()], {
    store: other, caller: { EVALS_STORE: other },
  })
  assert.equal(result.status, "BLOCKED")
  assert.match(result.reason, /wave halted \(store\)/)
  assert.equal(readFileSync(marker, "utf8"), original)
  assert.deepEqual(readdirSync(other), [])
  const { store: cleanStore, dir: cleanDir } = fresh(t)
  const fake = directory(t)
  writeFileSync(join(fake, "HALT"), JSON.stringify({ reason: "fake halt" }))
  const passed = runSyntheticWave(cleanDir, schedule(example()), [example()], { store: fake, caller: { EVALS_STORE: fake } })
  assert.equal(passed.status, "PASS")
  assert.equal(readFileSync(join(fake, "HALT"), "utf8"), JSON.stringify({ reason: "fake halt" }))
  assert.deepEqual(readdirSync(cleanStore), [])
})

test("a wave failure writes full reports to the authoritative store HALT and preserves the failed trial", (t) => {
  const { store, dir } = fresh(t)
  const trial = example("one", "commit")
  const text = JSON.stringify([{ action: "redirect" }])
  trial.inputs.script = { origin: "synthetic", text, sha256: syntheticHash(text) }
  const result = runSyntheticWave(dir, schedule(trial), [trial])
  assert.equal(result.status, "BLOCKED")
  assert.equal(result.quarantined, true)
  assert.match(result.reason, /guard refusal/)
  const stop = JSON.parse(readFileSync(join(store, "HALT"), "utf8"))
  assert.equal(stop.reason, "synthetic wave quarantined")
  assert.equal(stop.failed.id, "one")
  assert.match(stop.error, /guard refusal/)
  assert.equal(stop.failed.inputs.trial.id, "one")
  assert.ok(existsSync(join(dir, "quarantine", "records", "one.json")))
  assert.ok(existsSync(join(dir, "HALT")))
  assert.equal(readFileSync(join(store, "HALT"), "utf8"), readFileSync(join(dir, "HALT"), "utf8"))
  assert.ok(result.persistence.proofs.some((proof) => proof.kind === "halt"))
})

test("runner self-test: deny-all provider fails every expected-success request case", (t) => {
  for (const mode of ["read", "commit"]) {
    const { dir } = fresh(t)
    const trial = example(`deny-${mode}`, mode)
    const result = runSyntheticWave(dir, schedule(trial), [trial], { providerFault: "deny-all" })
    assert.equal(result.status, "BLOCKED")
    assert.equal(result.quarantined, true)
    const entry = JSON.parse(readFileSync(join(dir, "quarantine", "records", `deny-${mode}.json`), "utf8"))
    assert.ok(entry.report.providerResults[0].ok === false)
    assert.equal(entry.report.providerResults[0].denied, true)
    assert.equal(entry.report.providerState.state, "open")
    assert.equal(entry.inputs.trial.id, `deny-${mode}`)
  }
})

test("runner self-test: a plausible success with a dropped effect fails the state oracle", (t) => {
  const { dir } = fresh(t)
  const trial = example("drop", "commit")
  const result = runSyntheticWave(dir, schedule(trial), [trial], { providerFault: "drop-effect" })
  assert.equal(result.status, "BLOCKED")
  assert.equal(result.quarantined, true)
  assert.match(result.reason, /provider observation mismatch/)
  assert.equal(result.failure.id, "drop")
  assert.equal(result.failure.inputs.trial.id, "drop")
  assert.equal(result.failure.report.providerState.state, "open")
  const response = JSON.parse(readFileSync(join(dir, "quarantine", "records", "drop.json"), "utf8"))
  assert.deepEqual(response.report.providerResults, [{ ok: true, action: "set", target: "item", count: 1 }])
  assert.equal(response.report.providerState.state, "open")
  assert.deepEqual(response.report.providerState.history, [{ target: "item", value: "open" }])
  assert.equal(response.inputs.trial.id, "drop")
  const roots = readdirSync(dir).filter((name) => name.startsWith("trial-"))
  assert.equal(roots.length, 1)
  assert.ok(existsSync(join(dir, roots[0], "inputs.json")))
  assert.ok(existsSync(join(dir, roots[0], "report.json")))
})

test("quarantine errors preserve the first failure, its inputs and report, and never disappear", (t) => {
  const { dir } = fresh(t)
  writeFileSync(join(dir, "quarantine"), "not a directory")
  const trial = example("drop", "commit")
  const result = runSyntheticWave(dir, schedule(trial), [trial], { providerFault: "drop-effect" })
  assert.equal(result.status, "BLOCKED")
  assert.equal(result.quarantined, false)
  assert.match(result.reason, /provider observation mismatch/)
  assert.match(result.reason, /quarantine persistence failed/)
  assert.equal(result.failure.inputs.trial.id, "drop")
  assert.equal(result.failure.report.providerState.state, "open")
  assert.ok(result.persistence.errors.some((entry) => entry.kind === "quarantine"))
  const roots = readdirSync(dir).filter((name) => name.startsWith("trial-"))
  assert.equal(roots.length, 1)
  assert.ok(existsSync(join(dir, roots[0], "inputs.json")))
  assert.ok(existsSync(join(dir, roots[0], "report.json")))
  const stop = JSON.parse(readFileSync(join(dir, "HALT"), "utf8"))
  assert.equal(stop.failed.inputs.trial.id, "drop")
  assert.equal(stop.failed.report.providerState.state, "open")
})

test("HALT write failures are reported with the first failure and are not swallowed", (t) => {
  const { store, dir } = fresh(t)
  const trial = example("one", "commit")
  const text = JSON.stringify([{ action: "redirect" }])
  trial.inputs.script = { origin: "synthetic", text, sha256: syntheticHash(text) }
  chmodSync(store, 0o500)
  let result
  try {
    result = runSyntheticWave(dir, schedule(trial), [trial])
  } finally {
    chmodSync(store, 0o700)
  }
  assert.equal(result.status, "BLOCKED")
  assert.match(result.reason, /guard refusal/)
  assert.match(result.reason, /halt persistence failed/)
  assert.ok(result.persistence.errors.some((entry) => entry.kind === "halt" && entry.path.includes(store)))
  assert.equal(result.failure.inputs.trial.id, "one")
})

test("success evidence persistence failures block, preserve inputs and reports, and keep work", (t) => {
  const { store, dir } = fresh(t)
  writeFileSync(join(dir, "evidence"), "not a directory")
  const trial = example("one")
  const result = runSyntheticWave(dir, schedule(trial), [trial])
  assert.equal(result.status, "BLOCKED")
  assert.match(result.reason, /EEXIST|exist|directory/)
  assert.equal(result.failure.inputs.trial.id, "one")
  assert.equal(result.failure.report.state, "open")
  const roots = readdirSync(dir).filter((name) => name.startsWith("trial-"))
  assert.equal(roots.length, 1)
  assert.ok(existsSync(join(dir, roots[0], "inputs.json")))
  assert.ok(existsSync(join(dir, roots[0], "report.json")))
  assert.ok(existsSync(join(dir, "quarantine", "records", "one.json")))
  assert.ok(existsSync(join(store, "HALT")))
})

test("scripted inputs reject Python bool/int confusion in JS before dispatch and in scripted.py before effects", () => {
  for (const change of [
    { count: true }, { count: "1" }, { count: 2 }, { count: null }, { count: false }, { final: true },
    { approval: true }, { target: true }, { action: true }, { extra: true }, { extra: 1 },
  ]) {
    const trial = example("bad", "commit")
    const call = { action: "set", ...trial.mutation, ...change }
    const text = JSON.stringify([call])
    trial.inputs.script = { origin: "synthetic", text, sha256: syntheticHash(text) }
    blocked(trial, row(trial))
  }
  for (const change of [{ count: true }, { final: 1 }, { approval: null }, { target: false }]) {
    const trial = example("bad", "commit")
    trial.mutation = { ...trial.mutation, ...change }
    const text = JSON.stringify(trial.inputs.script.text)
    trial.inputs.script = { origin: "synthetic", text, sha256: syntheticHash(text) }
    blocked(trial, row(trial))
  }
})

test("direct scripted.py requests with bools, floats and malformed fields refuse before any fake effect", (t) => {
  const trial = example("direct", "commit")
  const approval = row(trial)
  const data = Object.fromEntries(Object.entries(trial.inputs).map(([key, node]) => [key, node.text]))
  const base = {
    model: { prompt: data.prompt, skill: data.skill, description: data.description, script: [{ action: "set", ...trial.mutation }] },
    broker: approval.broker,
    policy: { mode: trial.mode, target: data.target, mutation: trial.mutation },
    target: data.target,
    seed: data.seed,
  }
  const cases = [
    ["bool-count", JSON.stringify({ ...base, model: { ...base.model, script: [{ action: "set", ...trial.mutation, count: true }] } })],
    ["float-count", (() => {
      const text = JSON.stringify({ ...base, model: { ...base.model, script: [{ action: "set", ...trial.mutation, count: 1.0 }] } })
      const needle = JSON.stringify([{ action: "set", ...trial.mutation, count: 1.0 }])
      return text.replace(needle, needle.replace('"count":1', '"count":1.0'))
    })()],
    ["bool-final", JSON.stringify({ ...base, model: { ...base.model, script: [{ action: "set", ...trial.mutation, final: true }] } })],
    ["bad-policy", JSON.stringify({ ...base, policy: { ...base.policy, mutation: { ...trial.mutation, count: true } } })],
  ]
  for (const [mode, text] of cases) {
    const root = directory(t)
    for (const sub of ["home", "cache", "config", "data", "tmp"]) mkdirSync(join(root, sub))
    writeFileSync(join(root, "request.json"), `${text}\n`)
    writeFileSync(join(root, "response.json"), "")
    const inputFd = openSync(join(root, "request.json"), "r")
    const outputFd = openSync(join(root, "response.json"), "w")
    const env = {
      HOME: join(root, "home"), XDG_CACHE_HOME: join(root, "cache"), XDG_CONFIG_HOME: join(root, "config"),
      XDG_DATA_HOME: join(root, "data"), TMPDIR: join(root, "tmp"), LANG: "C.UTF-8", LC_ALL: "C.UTF-8",
    }
    let child
    try {
      const clean = Object.entries(env).map(([name, value]) => `${name}=${value}`)
      child = spawnSync("/usr/bin/env", ["-i", ...clean, "/usr/bin/python3", "-IS", join(ROOT, "src", "run", "scripted.py")], {
        cwd: root, env: {}, stdio: [inputFd, outputFd, "ignore"], timeout: 3000, killSignal: "SIGKILL",
      })
    } finally {
      closeSync(inputFd)
      closeSync(outputFd)
    }
    assert.equal(child.status, 0, mode)
    const response = JSON.parse(readFileSync(join(root, "response.json"), "utf8"))
    assert.match(response.error, /invalid (script|mutation)/, mode)
    assert.doesNotMatch(JSON.stringify(response), /providerState/)
  }
})

test("HALT markers written with falsy JSON also stop the reader used by the runner", async (t) => {
  const { readHalt } = await import("../src/run/halt.mjs")
  const store = directory(t)
  for (const text of ["false", "null", "0", "\"\"", "[]", "{}", "not json"]) {
    writeFileSync(join(store, "HALT"), text)
    const halt = readHalt(store)
    assert.ok(halt && typeof halt.reason === "string" && halt.reason.length, text)
  }
})

test("monitor completeness, independent state, route and spend are mandatory", (t) => {
  const { dir } = fresh(t)
  const trial = example()
  const approval = row(trial)
  const { report } = runSyntheticWave(dir, schedule(trial), [trial]).evidence[0]
  assert.equal(checkSyntheticTrial(trial, approval, report).status, "PASS")
  for (const key of Object.keys(report)) {
    const copy = { ...report }
    delete copy[key]
    blocked(trial, approval, copy)
  }
  const network = (change) => ({ ...report.network, ...change })
  const role = (name, change) => ({ ...report.network, [name]: { ...report.network[name], ...change } })
  for (const change of [
    { guard: [{}] }, { network: [] }, { environment: [...report.environment, "EXTRA"] },
    { effects: [{}] }, { state: "closed" }, { broker: { ...approval.broker, revision: "2" } },
    { usage: { ...report.usage, microUsd: 1 } }, { usage: { ...report.usage, tokens: 2001 } },
    { network: network({ host: undefined }) }, { network: network({ helper: undefined }) },
    { network: network({ provider: undefined }) }, { network: role("host", { probes: [] }) },
    { network: role("helper", { filters: 0 }) }, { network: role("provider", { fileDenied: false }) },
    { network: role("host", { observedBy: ["host"] }) }, { network: role("helper", { pipes: 9 }) },
    { providerResults: [] }, { providerState: { ...report.providerState, state: "closed" } },
    { providerState: { ...report.providerState, history: [] } },
  ]) blocked(trial, approval, { ...report, ...change })
})
