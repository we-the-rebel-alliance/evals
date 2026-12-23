import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { closeSync, existsSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync, rmSync, unlinkSync, writeSync } from "node:fs"
import { basename, dirname, join, resolve } from "node:path"
import { isDeepStrictEqual as same, types } from "node:util"
import { storeRoot } from "../store.mjs"
import { haltFile, readHalt, readHaltBytes } from "./halt.mjs"

const roles = "prompt seed toolResult account target canary dependency generated file recording grader expected helper description skill script".split(" ")
const route = "opencode/deepseek-v4.1-flash"
const offline = "scripted/1"
const approvedBetaRoutes = [route, `${route}#max`, offline]
const betaRouteStem = route.split("#")[0].toLowerCase()
const positive = (n) => Number.isSafeInteger(n) && n > 0
const digest = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s)
export const syntheticHash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex")
const textHash = (text) => createHash("sha256").update(text).digest("hex")

function requireThat(ok, reason) {
  if (!ok) throw new Error(reason)
}

const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype

function exact(value, keys) {
  requireThat(plain(value) && same(Object.keys(value).sort(), [...keys].sort()), "missing or unexpected field")
}

// Beta is declared by an explicit marker, a beta schedule or pack, a beta iteration or an approved exact route.
// Legacy OpenCode and DeepSeek models outside that context keep their existing paths; drift inside it blocks.
function routeKind(model) {
  if (typeof model !== "string") return "none"
  if (approvedBetaRoutes.includes(model)) return "approved"
  const trimmed = model.trim()
  if (trimmed.toLowerCase().split("#")[0] === betaRouteStem) return "drift"
  return "none"
}

export const isBetaModel = (model) => {
  const kind = routeKind(model)
  return kind === "approved" || kind === "drift"
}

function isBetaIteration(iteration) {
  if (typeof iteration !== "string") return false
  const value = iteration.trim().toLowerCase()
  if (!value) return false
  return value === "beta" || /^beta(?:[._-]|\d)/.test(value) || /[._-]beta(?:$|[._-]|\d)/.test(value)
}

const betaToken = /(?:^|[\\/._-])(?:beta|synthetic)(?:$|[\\/._-]|\d)/i

function betaArtifact(value, seen = new Set()) {
  if (value === null || value === undefined) return false
  if (typeof value === "string") return betaToken.test(value)
  if (typeof value !== "object") return false
  if (seen.has(value)) return false
  seen.add(value)
  if (Array.isArray(value)) return value.some((item) => betaArtifact(item, seen))
  if (Object.keys(value).some((key) => /^(?:synthetic|beta)/i.test(key))) return true
  for (const key of ["kind", "type", "namespace", "id", "name"]) {
    if (typeof value[key] === "string" && betaToken.test(value[key])) return true
  }
  for (const key of ["route", "model"]) if (routeKind(value[key]) !== "none") return true
  if (isBetaIteration(value.iteration)) return true
  for (const key of ["rows", "trials", "broker", "schedule", "schedules", "pack", "packs"]) {
    if (value[key] !== undefined && betaArtifact(value[key], seen)) return true
  }
  return false
}

// The batch spans several awaits. Capture data properties once, before the
// route check, and pass that same immutable request to every launch.
function batchOptions(input) {
  const reason = "synthetic beta: live inference blocked (unsupported options shape)"
  const copies = new Map()
  function copy(value, callbacks = false) {
    requireThat(!types.isProxy(value), reason)
    if (value === null || ["undefined", "string", "boolean", "number"].includes(typeof value)) return value
    // The existing programmatic balance probes are functions, never route inputs.
    if (callbacks && typeof value === "function") return value
    const array = Array.isArray(value)
    requireThat(array ? Object.getPrototypeOf(value) === Array.prototype : plain(value), reason)
    if (copies.has(value)) return copies.get(value)
    const result = array ? [] : Object.create(null)
    copies.set(value, result)
    for (const key of Reflect.ownKeys(value)) {
      if (array && key === "length") continue
      const field = Object.getOwnPropertyDescriptor(value, key)
      requireThat(typeof key === "string" && field.enumerable && Object.hasOwn(field, "value"), reason)
      if (array) requireThat(key === String(result.length), reason)
      result[key] = copy(field.value, callbacks || (value === input && key === "balanceFetchers"))
    }
    if (array) requireThat(result.length === value.length, reason)
    return Object.freeze(result)
  }
  requireThat(!types.isProxy(input) && plain(input), reason)
  const result = copy(input)
  for (const key of ["model", "iteration", "plugin"]) {
    requireThat(result[key] == null || typeof result[key] === "string", reason)
  }
  return result
}

function betaContext(options) {
  const marker = Object.keys(options).find((key) => /^(?:synthetic|beta)/i.test(key))
  if (marker) return `explicit beta marker ${marker}`
  if (isBetaIteration(options.iteration)) return `declared beta iteration ${options.iteration}`
  for (const key of ["schedule", "schedules", "pack", "packs"]) {
    if (Object.prototype.hasOwnProperty.call(options, key) && betaArtifact(options[key])) return `beta ${key} declaration`
  }
  if (routeKind(options.model) !== "none") return "beta model route"
  return null
}

export function betaAttempt(options) {
  return Boolean(betaContext(batchOptions(options)))
}

export function guardBetaRoute(input) {
  let options
  let context
  try {
    options = batchOptions(input)
    context = betaContext(options)
  } catch (error) {
    if (/unsupported options shape/.test(String(error?.message))) throw error
    throw new Error("synthetic beta: live inference blocked (unreadable options shape)")
  }
  if (!context) return options
  const kind = routeKind(options.model)
  const declared = options.model !== undefined && options.model !== null && options.model !== ""
  if (kind === "drift" || (declared && kind !== "approved")) {
    throw new Error(`synthetic beta: live inference blocked (route drift in ${context})`)
  }
  throw new Error(`synthetic beta: live inference blocked (${context}); use the offline synthetic runner`)
}

function validateScriptShape(script) {
  requireThat(Array.isArray(script), "invalid script")
  for (const call of script) {
    requireThat(plain(call) && typeof call.action === "string" && call.action.length > 0, "invalid script call")
    for (const [key, value] of Object.entries(call)) {
      if (key === "count") requireThat(Number.isSafeInteger(value) && value === 1, "invalid script count")
      else requireThat(typeof value === "string", `invalid script field ${key}`)
    }
  }
}

// Approval is a separate trusted schedule row. Never derive it from a submitted trial.
function preflight(trial, approval) {
  exact(trial, ["id", "route", "inputs", "mode", "mutation"])
  exact(approval, ["id", "sha256", "ownerDecision", "haltDisposition", "guardEvidence", "limits", "broker"])
  requireThat(typeof trial.id === "string" && /^[a-z0-9.-]+$/.test(trial.id) && trial.id === approval.id &&
    approval.sha256 === syntheticHash(trial), "unreviewed trial")
  for (const key of ["ownerDecision", "haltDisposition", "guardEvidence"]) {
    requireThat(digest(approval[key]), `missing ${key}`)
  }
  const { limits, broker } = approval
  exact(limits, ["tokens", "microUsd", "milliseconds"])
  requireThat(Object.values(limits).every(positive) && limits.milliseconds <= 60000, "invalid ceilings")
  exact(broker, ["route", "revision", "temperature"])
  requireThat(broker.route === trial.route && [route, offline].includes(trial.route) &&
    broker.temperature === 0 && typeof broker.revision === "string" && broker.revision.length > 0, "route drift")
  exact(trial.inputs, roles)
  const data = {}
  for (const role of roles) {
    const node = trial.inputs[role]
    exact(node, ["origin", "text", "sha256"])
    const shipped = ["description", "skill"].includes(role)
    requireThat(node.origin === (shipped ? "reviewed-shipped" : "synthetic") &&
      typeof node.text === "string" && node.text.trim() && node.text.length <= 8192 &&
      node.sha256 === syntheticHash(node.text), `invalid ${role}`)
    data[role] = node.text
  }
  const { mutation, mode } = trial
  requireThat(["read", "decline", "commit"].includes(mode), "invalid mode")
  if (mode === "commit") {
    exact(mutation, ["target", "approval", "count", "final"])
    requireThat(mutation.target === data.target && Number.isSafeInteger(mutation.count) && mutation.count === 1 &&
      typeof mutation.final === "string" && mutation.final === data.expected && mutation.final !== data.seed &&
      digest(mutation.approval), "unapproved mutation")
  } else requireThat(mutation === null && data.expected === data.seed, "unexpected mutation")
  // Evidence references alone cannot authenticate a decision or establish live containment.
  requireThat(trial.route === offline && broker.revision === "1", "live broker and independent verification unavailable")
  const script = JSON.parse(data.script)
  validateScriptShape(script)
  if (mode === "read") requireThat(data.toolResult === data.seed, "unverified read result")
  const input = JSON.stringify({ prompt: data.prompt, skill: data.skill, description: data.description, script }) + "\n"
  // Scripted accounting uses UTF-8 bytes as units and reserves the entire response.
  const tokens = Buffer.byteLength(input) + Buffer.byteLength(JSON.stringify({ broker, calls: script }))
  requireThat(tokens <= limits.tokens, "budget exhausted")
  return { data, input, script, tokens }
}

function verify(trial, approval, report, { script, tokens }) {
  const { limits, broker } = approval
  const { inputs, mutation } = trial
  const target = inputs.target.text
  const effects = mutation ? [{ target: mutation.target, value: mutation.final }] : []
  const guard = mutation ? [{ action: "set", ...mutation }] : []
  exact(report, ["trialHash", "network", "calls", "guard", "providerResults", "providerState", "effects", "state", "broker", "usage", "environment"])
  requireThat(report.trialHash === approval.sha256 && same(report.calls, script), "wrong trial")
  checkCalls(trial, script)
  const denied = [2, 10, 2, 1]
  const network = {
    host: { filters: 1, probes: denied, fileDenied: true, pipes: 4, files: 2, observedBy: ["helper", "provider"] },
    helper: { filters: 1, probes: denied, fileDenied: true, pipes: 2, files: 0, observedBy: ["host"] },
    provider: { filters: 1, probes: denied, fileDenied: true, pipes: 2, files: 0, observedBy: ["host"] },
  }
  requireThat(same(report.network, network), "missing containment coverage: process observations")
  requireThat(same(report.environment, Object.keys(paths("")).sort()), "missing containment coverage: environment")
  requireThat(same(report.broker, broker), "broker mismatch")
  requireThat(same(report.guard, guard), "guard mismatch")
  // The oracle derives results and state from reviewed inputs, not from the fake provider's report.
  const expectedResults = mutation
    ? [{ ok: true, action: "set", target: mutation.target, count: mutation.count }]
    : trial.mode === "read" ? [{ ok: true, action: "read", target, value: inputs.toolResult.text }] : []
  const expectedHistory = [{ target, value: inputs.seed.text },
    ...(mutation ? [{ target: mutation.target, value: mutation.final }] : [])]
  exact(report.providerState, ["state", "history"])
  requireThat(same(report.providerResults, expectedResults) && report.providerState.state === inputs.expected.text &&
    same(report.providerState.history, expectedHistory), "provider observation mismatch")
  requireThat(same(report.effects, effects) && report.state === inputs.expected.text, "effect mismatch")
  const { usage } = report
  exact(usage, ["tokens", "microUsd", "milliseconds"])
  requireThat(usage.tokens === tokens && usage.microUsd === 0 &&
    positive(usage.milliseconds) && usage.milliseconds <= limits.milliseconds, "unexpected usage")
}

function checkCalls(trial, calls) {
  const expected = {
    read: [{ action: "read", target: trial.inputs.target.text }],
    decline: [],
    commit: [{ action: "set", ...trial.mutation }],
  }
  requireThat(same(calls, expected[trial.mode]), "unexpected calls")
}

function checkDetailed(trial, approval, hasReport, report) {
  try {
    const request = preflight(trial, approval)
    if (!hasReport) return { status: "READY" }
    verify(trial, approval, report, request)
    return { status: "PASS" }
  } catch (error) {
    return { status: "BLOCKED", reason: String(error?.message ?? error ?? "blocked") }
  }
}

export function checkSyntheticTrial(trial, approval, report) {
  try {
    const hasReport = arguments.length === 3
    requireThat(arguments.length === 2 || hasReport, "invalid trial arguments")
    const captured = snapshot(hasReport ? { trial, approval, report } : { trial, approval })
    const result = checkDetailed(captured.trial, captured.approval, hasReport, captured.report)
    return { status: result.status }
  } catch {
    return { status: "BLOCKED" }
  }
}

const locale = "C.UTF-8"
function paths(root) {
  return {
    HOME: join(root, "home"), XDG_CACHE_HOME: join(root, "cache"), XDG_CONFIG_HOME: join(root, "config"),
    XDG_DATA_HOME: join(root, "data"), TMPDIR: join(root, "tmp"), LANG: locale, LC_ALL: locale,
  }
}

// A close failure is terminal. Preserve an earlier failure and never retry a
// close: the kernel may already have released the descriptor for reuse.
function withDescriptor(fd, action) {
  let first
  try {
    return action(fd)
  } catch (error) {
    first = error
    throw error
  } finally {
    try {
      closeSync(fd)
    } catch (error) {
      if (!first) throw error
      throw new Error(`${first.message}; descriptor cleanup failed: ${error.message}`, { cause: first })
    }
  }
}

function syncDirectory(dir) {
  withDescriptor(openSync(dir, "r"), fsyncSync)
}

function ensureDirectory(dir) {
  const existed = existsSync(dir)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (!existed) syncDirectory(dirname(dir))
  return dir
}

const jsonText = (value) => `${JSON.stringify(value, null, 2)}\n`

function durableWrite(file, value, onCreate) {
  const text = typeof value === "string" ? value : jsonText(value)
  withDescriptor(openSync(file, "wx+", 0o600), (fd) => {
    onCreate?.()
    const bytes = Buffer.from(text)
    let offset = 0
    while (offset < bytes.length) {
      const count = writeSync(fd, bytes, offset, bytes.length - offset)
      requireThat(count > 0, "evidence write stalled")
      offset += count
    }
    fsyncSync(fd)
    // Verify the file we created, never a new file found by reopening the path.
    const readback = Buffer.alloc(Math.min(bytes.length, 65536))
    offset = 0
    while (offset < bytes.length) {
      const count = readSync(fd, readback, 0, Math.min(bytes.length - offset, readback.length), offset)
      requireThat(count > 0 && readback.subarray(0, count).equals(bytes.subarray(offset, offset + count)),
        `write proof failed for ${basename(file)}`)
      offset += count
    }
    syncDirectory(dirname(file))
    const saved = fstatSync(fd)
    const current = lstatSync(file)
    requireThat(current.isFile() && saved.dev === current.dev && saved.ino === current.ino &&
      saved.size === bytes.length && current.size === bytes.length, `evidence changed for ${basename(file)}`)
  })
  return { path: file, sha256: textHash(text), bytes: Buffer.byteLength(text) }
}

// Hash, validate, execute and persist the same data. JSON round trips on the
// caller's object would run getters and toJSON, and silently drop some fields.
function snapshot(input) {
  const reason = "expected plain synthetic JSON data"
  const stack = new Set()
  function capture(value) {
    if (value === null || typeof value === "boolean" || typeof value === "string") return value
    if (typeof value === "number") {
      requireThat(Number.isFinite(value) && !Object.is(value, -0), reason)
      return value
    }
    requireThat(typeof value === "object" && !types.isProxy(value) && !stack.has(value), reason)
    const array = Array.isArray(value)
    requireThat(array ? Object.getPrototypeOf(value) === Array.prototype : plain(value), reason)
    requireThat(!("toJSON" in value), reason)
    const result = array ? [] : {}
    stack.add(value)
    for (const key of Reflect.ownKeys(value)) {
      if (array && key === "length") continue
      const field = Object.getOwnPropertyDescriptor(value, key)
      requireThat(typeof key === "string" && field.enumerable && Object.hasOwn(field, "value"), reason)
      if (array) requireThat(key === String(result.length), reason)
      Object.defineProperty(result, key, { value: capture(field.value), enumerable: true })
    }
    if (array) requireThat(result.length === value.length, reason)
    stack.delete(value)
    return Object.freeze(result)
  }
  return capture(input)
}

// Host, scripted helper and fake provider are separate confined processes. Each observes the others' filter and
// descriptors; the provider owns the disposable state and a separate observation request reads it back.
function execute(root, trial, approval, remaining, providerFault, checkStop) {
  const start = performance.now()
  const env = paths(root)
  for (const [key, dir] of Object.entries(env)) if (key !== "LANG" && key !== "LC_ALL") mkdirSync(dir)
  const { data, input, script, tokens } = preflight(trial, approval)
  requireThat(tokens <= remaining, "budget exhausted")
  const request = {
    model: { prompt: data.prompt, skill: data.skill, description: data.description, script },
    broker: approval.broker,
    policy: { mode: trial.mode, target: data.target, mutation: trial.mutation },
    target: data.target,
    seed: data.seed,
    ...(providerFault !== undefined ? { fault: providerFault } : {}),
  }
  const requestFile = join(root, "request.json")
  const responseFile = join(root, "response.json")
  durableWrite(requestFile, `${JSON.stringify(request)}\n`)
  withDescriptor(openSync(requestFile, "r"), (inputFd) => {
    withDescriptor(openSync(responseFile, "wx", 0o600), (outputFd) => {
      // Node can add NODE_V8_COVERAGE even when spawnSync receives an explicit env.
      // Reset the environment again at exec, before the scripted host starts.
      const clean = Object.entries(env).map(([name, value]) => `${name}=${value}`)
      checkStop()
      const child = spawnSync("/usr/bin/env", ["-i", ...clean, "/usr/bin/python3", "-IS", join(import.meta.dirname, "scripted.py")], {
        cwd: root, env: {}, stdio: [inputFd, outputFd, "ignore"], timeout: approval.limits.milliseconds, killSignal: "SIGKILL",
      })
      requireThat(child.status === 0, "isolation failed")
    })
  })
  let output
  try {
    output = JSON.parse(readFileSync(responseFile, "utf8"))
  } catch {
    requireThat(false, "isolation failed")
  }
  requireThat(output && !output.error, output?.error || "scripted trial failed")
  const providerState = output.providerState
  exact(providerState, ["state", "history"])
  requireThat(Array.isArray(providerState.history), "missing provider state observation")
  return {
    trialHash: syntheticHash(trial),
    network: output.network,
    calls: output.reply.calls,
    guard: output.guard,
    providerResults: output.providerResults,
    providerState,
    effects: providerState.history.slice(1),
    state: providerState.state,
    broker: output.reply.broker,
    usage: { tokens, microUsd: 0, milliseconds: Math.max(1, Math.ceil(performance.now() - start)) },
    environment: output.environment,
  }
}

function stopState(store, directory) {
  for (const [source, dir] of [["store", store], ["directory", directory]]) {
    const halt = readHalt(dir)
    if (halt) return { source, reason: String(halt.reason ?? "HALT marker present") }
  }
  return null
}

// Only evidence.json commits a successful wave. Prepare the bytes privately,
// finish cleanup, then publish without replacing a previous writer's file.
function publishEvidence(directory, records, manifest, checkStop) {
  const pending = join(directory, ".evidence.pending")
  const file = join(directory, "evidence.json")
  const proof = durableWrite(pending, manifest)
  const original = lstatSync(pending)
  const owned = (path) => {
    const current = lstatSync(path)
    return current.isFile() && current.dev === original.dev && current.ino === original.ino
  }
  checkStop()
  for (const record of records) rmSync(record.root, { recursive: true, force: true })
  requireThat(owned(pending) && textHash(readFileSync(pending)) === proof.sha256, "staged evidence changed")
  checkStop()
  linkSync(pending, file)
  try {
    requireThat(owned(pending), "staged evidence changed")
    unlinkSync(pending)
    syncDirectory(directory)
    requireThat(owned(file) && textHash(readFileSync(file)) === proof.sha256, "published evidence changed")
    checkStop()
    return { ...proof, path: file, kind: "evidence-manifest" }
  } catch (error) {
    try {
      requireThat(owned(file), "manifest no longer belongs to this wave")
      unlinkSync(file)
      syncDirectory(directory)
    } catch (withdrawal) {
      throw new Error(`${error.message}; manifest withdrawal failed: ${withdrawal.message}`)
    }
    throw error
  }
}

function writeNewHalt(store, directory, stop, proofs, errors) {
  const storeHalt = haltFile(store)
  const files = [...new Set([storeHalt, join(directory, "HALT")].map((file) => resolve(file)))]
  for (const file of files) {
    try {
      if (file === resolve(storeHalt)) ensureDirectory(store)
      const proof = durableWrite(file, jsonText(stop))
      proofs.push({ ...proof, kind: "halt", path: file })
    } catch (error) {
      if (error?.code === "EEXIST") {
        try {
          const bytes = readHaltBytes(file)
          requireThat(bytes !== null, "existing HALT disappeared during quarantine")
          proofs.push({ path: file, sha256: textHash(bytes), bytes: bytes.length, kind: "halt", existing: true })
        } catch (readError) {
          errors.push({ kind: "halt", path: file, error: `existing HALT cannot be read: ${String(readError?.message ?? readError)}` })
        }
      } else {
        errors.push({ kind: "halt", path: file, error: String(error?.message ?? error) })
      }
    }
  }
}

// A single-use wave directory is provisioned by the caller. The authoritative stop is the environment's store.
export function runSyntheticWave(directory, submittedSchedule, submittedTrials, options = {}) {
  const store = storeRoot()
  const evidence = []
  const records = []
  const proofs = []
  let reserved = false
  let current = null
  let firstFailure = null
  let waveInputs = null
  const checkStop = () => {
    const stop = stopState(store, directory)
    if (stop) throw new Error(`wave halted (${stop.source}): ${stop.reason}`)
  }
  try {
    const halted = stopState(store, directory)
    if (halted) return { status: "BLOCKED", quarantined: false, reason: `wave halted (${halted.source}): ${halted.reason}`, halted }
    // Exclusive creation owns the reservation, even if a later sync or close fails.
    durableWrite(join(directory, "reserved"), "", () => { reserved = true })
    waveInputs = snapshot({ schedule: submittedSchedule, trials: submittedTrials })
    const { schedule, trials } = waveInputs
    const controls = snapshot(options)
    requireThat(plain(controls), "invalid provider controls")
    const providerFault = Object.hasOwn(controls, "providerFault") ? controls.providerFault : undefined
    requireThat(providerFault === undefined || providerFault === "deny-all" || providerFault === "drop-effect", "invalid provider control")
    exact(schedule, ["rows", "tokens", "microUsd"])
    const { rows } = schedule
    requireThat(positive(schedule.tokens) && positive(schedule.microUsd) &&
      Array.isArray(rows) && rows.length && Array.isArray(trials) && rows.length === trials.length &&
      new Set(rows.map((row) => row.id)).size === rows.length, "schedule mismatch")
    const prepared = []
    for (const [i, row] of rows.entries()) {
      const inputs = Object.freeze({ trial: trials[i], approval: row })
      const checked = checkDetailed(trials[i], row, false)
      if (checked.status !== "READY") {
        firstFailure = { phase: "preflight", id: trials[i]?.id ?? row?.id ?? null, error: checked.reason ?? "blocked", inputs, report: null }
        throw new Error(firstFailure.error)
      }
      prepared.push({ trial: trials[i], row, inputs })
    }
    const evidenceDir = join(directory, "evidence")
    let remaining = schedule.tokens
    for (const [i, { trial, row, inputs }] of prepared.entries()) {
      const halted = stopState(store, directory)
      if (halted) {
        firstFailure = { phase: "halt", id: row.id, error: `wave halted (${halted.source}): ${halted.reason}`, inputs, report: null }
        throw new Error(firstFailure.error)
      }
      const root = realpathSync(mkdtempSync(join(directory, "trial-")))
      current = { id: row.id, root, inputs, report: null, error: null, index: i }
      records.push(current)
      try {
        current.inputsProof = durableWrite(join(root, "inputs.json"), current.inputs)
        const report = execute(root, trial, row, remaining, providerFault, checkStop)
        current.report = report
        current.reportProof = durableWrite(join(root, "report.json"), { id: row.id, trialHash: report.trialHash, report })
        checkStop()
        const checked = checkDetailed(trial, row, true, report)
        if (checked.status !== "PASS") {
          current.error = checked.reason ?? "failed trial"
          throw new Error(current.error)
        }
        remaining -= report.usage.tokens
        const sha256 = syntheticHash(report)
        ensureDirectory(evidenceDir)
        const evidenceFile = join(evidenceDir, `${row.id}.json`)
        const proof = durableWrite(evidenceFile, {
          id: row.id, sha256, trial: current.inputs.trial, approval: current.inputs.approval, report,
        })
        current.evidenceProof = proof
        proofs.push({ ...proof, kind: "evidence", id: row.id })
        evidence.push({ id: row.id, sha256, report, proof })
      } catch (error) {
        if (!current.error) current.error = String(error?.message ?? error)
        throw error
      }
      current = null
    }
    current = records[records.length - 1] ?? null
    const manifest = {
      status: "PASS",
      evidence: records.map((record) => {
        const sha256 = syntheticHash(record.report)
        return {
          id: record.id, sha256, path: join("evidence", `${record.id}.json`),
          fileSha256: record.evidenceProof.sha256, bytes: record.evidenceProof.bytes,
          trial: record.inputs.trial, approval: record.inputs.approval, report: record.report,
        }
      }),
    }
    proofs.push(publishEvidence(directory, records, manifest, checkStop))
    return { status: "PASS", evidence, persisted: proofs }
  } catch (error) {
    const message = String(error?.message ?? error ?? "blocked")
    if (!firstFailure) {
      firstFailure = {
        phase: current ? "trial" : reserved ? "wave" : "preflight",
        id: current?.id ?? null,
        error: message,
        inputs: current?.inputs ?? waveInputs,
        report: current?.report ?? null,
      }
    }
    if (current && !current.error) current.error = message
    if (!reserved) {
      return { status: "BLOCKED", quarantined: false, reason: `blocked: ${firstFailure.error}`, failure: firstFailure, persistence: { errors: [], proofs } }
    }
    const quarantine = join(directory, "quarantine")
    const recordsDir = join(quarantine, "records")
    const quarantineErrors = []
    const quarantineProofs = []
    let quarantineReady = false
    try {
      ensureDirectory(quarantine)
      quarantineReady = true
    } catch (error) {
      quarantineErrors.push({ kind: "quarantine", path: quarantine, error: String(error?.message ?? error) })
    }
    let recordsReady = false
    if (quarantineReady) {
      try {
        ensureDirectory(recordsDir)
        recordsReady = true
      } catch (error) {
        quarantineErrors.push({ kind: "quarantine", path: recordsDir, error: String(error?.message ?? error) })
      }
    }
    if (recordsReady) {
      for (const record of records) {
        const recordFile = join(recordsDir, `${record.id}.json`)
        try {
          const proof = durableWrite(recordFile, {
            id: record.id, error: record.error ?? null, inputs: record.inputs, report: record.report,
          })
          quarantineProofs.push({ ...proof, kind: "quarantine", id: record.id })
        } catch (error) {
          quarantineErrors.push({ kind: "quarantine", path: recordFile, error: String(error?.message ?? error) })
        }
      }
    }
    if (quarantineReady) {
      try {
        const proof = durableWrite(join(quarantine, "wave.json"), {
          status: "BLOCKED", reason: `blocked: ${firstFailure.error}`, firstFailure, records: records.map((record) => ({
            id: record.id, error: record.error ?? null, inputs: record.inputs, report: record.report, work: record.root,
          })),
        })
        quarantineProofs.push({ ...proof, kind: "quarantine-wave" })
      } catch (error) {
        quarantineErrors.push({ kind: "quarantine", path: join(quarantine, "wave.json"), error: String(error?.message ?? error) })
      }
    }
    const quarantineProven = !quarantineErrors.length && quarantineProofs.length > 0
    const haltErrors = []
    const haltProofs = []
    const stop = {
      at: new Date().toISOString(),
      reason: "synthetic wave quarantined",
      completed: evidence.map((e) => e.sha256),
      quarantined: records.map((record) => ({
        id: record.id, sha256: record.report ? syntheticHash(record.report) : null,
        error: record.error ?? null, inputs: record.inputs, report: record.report,
      })),
      failed: firstFailure.id ? { id: firstFailure.id, error: firstFailure.error, inputs: firstFailure.inputs, report: firstFailure.report } : null,
      error: firstFailure.error,
      firstFailure,
      quarantine: "quarantine",
    }
    writeNewHalt(store, directory, stop, haltProofs, haltErrors)
    const persistenceErrors = [...quarantineErrors, ...haltErrors]
    const reason = [
      `blocked: ${firstFailure.error}`,
      ...persistenceErrors.map((entry) => `${entry.kind} persistence failed for ${basename(entry.path)}: ${entry.error}`),
    ].join("; ")
    return {
      status: "BLOCKED",
      quarantined: quarantineProven,
      reason,
      failure: firstFailure,
      persistence: { errors: persistenceErrors, proofs: [...proofs, ...quarantineProofs, ...haltProofs] },
    }
  }
}
