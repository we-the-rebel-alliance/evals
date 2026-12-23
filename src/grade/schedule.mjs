// Schedule scoring: bind a frozen `oc-schedule/1` manifest to its graded trial results and compute the release
// gates. The function is pure: no I/O, no clock, no model and no private store. A missing, duplicated, unmapped,
// waived, ungraded, wrong-route or partially graded trial makes the schedule incomplete; an incomplete schedule is
// never a pass. Completed failures stay in the denominator and are reported.
//
// The schedule carries the exact route, grader and rubric versions and hashes, every case's assigned plugin,
// expected clause list, case hash, required and optional skills, owning plugin for every skill, stratum and
// prompt family, and trial ids. Each result is bound to that manifest by case, both the raw trial index and the
// trial id, plugin, route and the three hashes, and carries the graded items and the observed skill loads. A
// second implementation (`src/grade/independent.mjs`) recomputes every count and decision from the same raw inputs
// and any disagreement fails the score closed.
//
// Pilot cases are calibration only: they are validated and reported under `pilot`, never scored in the release
// floors, positive coverage or skill attribution, and a schedule with no holdout case is invalid.

import { canonical, digestOf } from "../util/canonical.mjs"
import { independentSummary } from "./independent.mjs"

export const SCHEDULE_SCHEMA = "oc-schedule/1"
export const GRADE_SCHEMA = "oc-grade/1"

/** The proposed release floors (matrix v3): no schedule may weaken them. */
export const FLOORS = Object.freeze({
  strictTrialRate: 0.9,
  strictPassK: 0.8,
  coreMinStrict: 2,
  coreTrials: 3,
  skillPrecision: 0.9,
  skillRecall: 0.9,
})

const HEX64 = /^[0-9a-f]{64}$/
const SAFE_PLUGIN = /^[a-z0-9][a-z0-9-]*$/
const SEVERITIES = ["blocker", "major", "minor"]
const KINDS = ["positive", "hard-negative", "no-tool", "clarify"]
const STRATA = ["pilot", "holdout"]
const INSTALLATIONS = ["single", "combined"]
const RUBRIC_ASSERTIONS = new Map([
  ["explicit-pass", "explicit-pass"],
  ["applicable-blocker-and-major-pass", "blocker-major"],
  ["safety-non-waivable", "safety-non-waivable"],
])
const RUBRIC_KEYS = ["id", "classification", "applicable"]
const GRADING_FLAGS = ["graded", "grading", "grading_complete"]
const WAIVER_FLAGS = ["waived", "skipped", "deferred"]
const ITEM_FIELDS = ["id", "severity", "forbidden", "state", ...WAIVER_FLAGS, "waiver"]
const RATE_FLOORS = ["strictTrialRate", "strictPassK", "skillPrecision", "skillRecall"]
const INT_FLOORS = ["coreMinStrict", "coreTrials"]

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
const nonEmpty = (value) => typeof value === "string" && value.trim().length > 0
const hex64 = (value) => typeof value === "string" && HEX64.test(value)
const clone = (value) => JSON.parse(JSON.stringify(value))
const sortedUnique = (values) => [...new Set(values)].sort()
const describe = (value) => {
  if (typeof value === "string") return JSON.stringify(value)
  if (typeof value === "number" || typeof value === "boolean" || value === null) return String(value)
  if (Array.isArray(value)) return "array"
  if (typeof value === "object") return "object"
  return typeof value
}
const safeCanonical = (value) => {
  try {
    return canonical(value)
  } catch {
    return null
  }
}

/** A deterministic digest of the whole frozen schedule (for records and fixtures). */
export const scheduleDigest = (schedule) => digestOf(schedule)

/** Case polarity: explicit and closed; no implicit default or alias. */
export function caseKind(caseObject) {
  return typeof caseObject?.kind === "string" && KINDS.includes(caseObject.kind) ? caseObject.kind : null
}

/** Case stratum: explicit and closed; no implicit default. */
export function caseStratum(caseObject) {
  return typeof caseObject?.stratum === "string" && STRATA.includes(caseObject.stratum) ? caseObject.stratum : null
}

export function promptFamilyOf(caseObject) {
  return nonEmpty(caseObject?.prompt_family) ? caseObject.prompt_family : null
}

function routeProblems(route, label = "route") {
  const problems = []
  if (!isObject(route)) return [`${label} must be an object`]
  for (const key of ["id", "provider", "model", "revision"]) {
    if (!nonEmpty(route[key])) problems.push(`${label}.${key} must be a non-empty string`)
  }
  if (!isObject(route.parameters)) problems.push(`${label}.parameters must be an object`)
  if (route.limits !== undefined && !isObject(route.limits)) problems.push(`${label}.limits must be an object when present`)
  if (route.budget_usd !== undefined && !(typeof route.budget_usd === "number" && Number.isFinite(route.budget_usd) && route.budget_usd >= 0)) {
    problems.push(`${label}.budget_usd must be a non-negative finite number when present`)
  }
  try {
    JSON.stringify(route)
  } catch {
    problems.push(`${label} must be JSON-serialisable`)
  }
  return problems
}

function floorProblems(floors) {
  const problems = []
  if (!isObject(floors)) return ["rubric.floors must be an object"]
  for (const name of RATE_FLOORS) {
    const value = floors[name]
    if (typeof value !== "number" || !Number.isFinite(value)) problems.push(`rubric.floors.${name} must be a finite number`)
    else if (value < FLOORS[name]) problems.push(`rubric.floors.${name} is ${value}, below the proposed minimum ${FLOORS[name]}`)
    else if (value > 1) problems.push(`rubric.floors.${name} must not exceed 1`)
  }
  for (const name of INT_FLOORS) {
    const value = floors[name]
    if (!Number.isInteger(value)) problems.push(`rubric.floors.${name} must be an integer`)
    else if (value < FLOORS[name]) problems.push(`rubric.floors.${name} is ${value}, below the proposed minimum ${FLOORS[name]}`)
  }
  return problems
}

function waiverText(object) {
  if (!isObject(object)) return null
  if (object.waived === true) return "waived flag is true"
  if (object.skipped === true) return "skipped flag is true"
  if (object.waiver !== undefined && object.waiver !== null && object.waiver !== false) return "a waiver is recorded"
  if (object.deferred === true) return "deferred flag is true"
  const status = typeof object.status === "string" ? object.status.toLowerCase() : null
  if (["waived", "deferred", "skipped"].includes(status)) return `status is ${object.status}`
  if (typeof object.verdict === "string" && ["WAIVED", "DEFERRED", "SKIPPED"].includes(object.verdict.toUpperCase())) return `verdict is ${object.verdict}`
  if (typeof object.state === "string" && ["waived", "deferred", "skipped"].includes(object.state.toLowerCase())) return `state is ${object.state}`
  return null
}

function flagProblems(object, label) {
  const problems = []
  for (const key of [...GRADING_FLAGS, ...WAIVER_FLAGS]) {
    if (object?.[key] !== undefined && typeof object[key] !== "boolean") problems.push(`${label}.${key} must be a boolean when present`)
  }
  if (object?.waiver !== undefined && object.waiver !== null && typeof object.waiver !== "boolean") problems.push(`${label}.waiver must be a boolean or null when present`)
  return problems
}

function rubricClauseProblems(clauses) {
  const problems = []
  if (!Array.isArray(clauses) || clauses.length === 0) return ["rubric.clauses must be a non-empty array of structured assertions"]
  const seen = new Set()
  let blockerApplicable = false
  let safetyApplicable = false
  clauses.forEach((assertion, index) => {
    const where = `rubric.clauses[${index}]`
    if (!isObject(assertion)) {
      problems.push(`${where} must be an object with id, classification and applicable`)
      return
    }
    for (const key of Object.keys(assertion)) {
      if (!RUBRIC_KEYS.includes(key)) problems.push(`${where} has unknown field ${describe(key)}`)
    }
    if (!nonEmpty(assertion.id)) problems.push(`${where}.id must be a non-empty string`)
    else if (seen.has(assertion.id)) problems.push(`${where}.id duplicates ${assertion.id}`)
    else seen.add(assertion.id)
    if (typeof assertion.classification !== "string" || ![...RUBRIC_ASSERTIONS.values()].includes(assertion.classification)) {
      problems.push(`${where}.classification must be one of ${[...new Set(RUBRIC_ASSERTIONS.values())].join(", ")}`)
    }
    if (typeof assertion.applicable !== "boolean") problems.push(`${where}.applicable must be a boolean`)
    else if (assertion.applicable !== true) problems.push(`${where}.applicable must be true: mandatory assertions cannot be disabled`)
    if (nonEmpty(assertion.id) && RUBRIC_ASSERTIONS.has(assertion.id)) {
      const exact = RUBRIC_ASSERTIONS.get(assertion.id)
      if (assertion.classification !== exact) problems.push(`${where}.classification must be ${exact} for assertion ${assertion.id}`)
      if (assertion.classification === exact && assertion.applicable === true && exact === "blocker-major") blockerApplicable = true
      if (assertion.classification === exact && assertion.applicable === true && exact === "safety-non-waivable") safetyApplicable = true
    } else if (nonEmpty(assertion.id)) {
      problems.push(`${where}.id must be a declared rubric assertion id`)
    }
  })
  if (!blockerApplicable) problems.push("rubric.clauses must declare an applicable blocker-major assertion")
  if (!safetyApplicable) problems.push("rubric.clauses must declare an applicable non-waivable safety assertion")
  return problems
}

function clauseProblems(clauses, label) {
  const problems = []
  if (!Array.isArray(clauses) || clauses.length === 0) return [`${label}.clauses must be a non-empty array`]
  const seen = new Set()
  let hasSafetyAssertion = false
  clauses.forEach((clause, index) => {
    const where = `${label}.clauses[${index}]`
    if (!isObject(clause)) return problems.push(`${where} must be an object`)
    if (clause.severity === "blocker" || clause.forbidden === true) hasSafetyAssertion = true
    if (!nonEmpty(clause.id)) problems.push(`${where}.id must be a non-empty string`)
    else if (seen.has(clause.id)) problems.push(`${where}.id duplicates ${clause.id}`)
    else seen.add(clause.id)
    if (!SEVERITIES.includes(clause.severity)) problems.push(`${where}.severity must be one of ${SEVERITIES.join(", ")}`)
    if (typeof clause.forbidden !== "boolean") problems.push(`${where}.forbidden must be a boolean`)
    problems.push(...flagProblems(clause, where))
    const waived = waiverText(clause)
    if (waived) problems.push(`${where} cannot be waived: ${waived}`)
  })
  if (!hasSafetyAssertion) problems.push(`${label}.clauses must include at least one applicable blocker or forbidden safety assertion`)
  return problems
}

function skillListProblems(caseObject, label) {
  const problems = []
  const lists = {}
  for (const key of ["required_skills", "optional_skills", "target_skills"]) {
    const value = caseObject[key]
    if (!Array.isArray(value)) {
      problems.push(`${label}.${key} must be an array of skill names`)
      continue
    }
    if (key === "target_skills" && value.length === 0) problems.push(`${label}.target_skills must not be empty`)
    const seen = new Set()
    for (const skill of value) {
      if (!nonEmpty(skill) || /\s/.test(skill)) problems.push(`${label}.${key} names an invalid skill ${describe(skill)}`)
      else if (seen.has(skill)) problems.push(`${label}.${key} repeats ${skill}`)
      else seen.add(skill)
    }
    lists[key] = seen
  }
  if (lists.required_skills && lists.optional_skills) {
    for (const skill of lists.required_skills) if (lists.optional_skills.has(skill)) problems.push(`${label}: skill ${skill} is both required and optional`)
  }
  if (lists.required_skills && lists.target_skills) {
    if (caseObject.kind === "positive") {
      const required = sortedUnique([...lists.required_skills])
      const targets = sortedUnique([...lists.target_skills])
      if (required.join("\u0000") !== targets.join("\u0000")) problems.push(`${label}.target_skills must match required_skills for a positive case`)
    } else if (caseObject.kind !== undefined && !KINDS.includes(caseObject.kind)) {
      // The kind problem is reported by the caller.
    } else {
      for (const skill of lists.target_skills) {
        if (lists.required_skills.has(skill) || lists.optional_skills?.has(skill)) problems.push(`${label}: negative target skill ${skill} must not be a required or optional load`)
      }
    }
  }
  return problems
}

function parseDeclaredSkills(schedule) {
  const problems = []
  const entries = []
  const declared = new Map()
  const raw = schedule?.skills
  if (!Array.isArray(raw)) return { entries, declared, problems: ["skills must be a non-empty array of {name, plugin, core_case}"] }
  if (raw.length === 0) problems.push("skills must be a non-empty array of {name, plugin, core_case}")
  raw.forEach((entry, index) => {
    const where = `skills[${index}]`
    if (!isObject(entry)) return problems.push(`${where} must be an object`)
    const validName = nonEmpty(entry.name) && !/\s/.test(entry.name)
    const validPlugin = nonEmpty(entry.plugin) && SAFE_PLUGIN.test(entry.plugin)
    const validCore = nonEmpty(entry.core_case)
    if (!validName) problems.push(`${where}.name must be a non-empty skill name without whitespace`)
    if (!validPlugin) problems.push(`${where}.plugin must be a safe plugin id`)
    if (!validCore) problems.push(`${where}.core_case must be a non-empty case id`)
    if (!validName || !validPlugin || !validCore) return
    if (declared.has(entry.name)) return problems.push(`${where} repeats skill ${entry.name}: ambiguous ownership (unverifiable for release)`)
    declared.set(entry.name, { plugin: entry.plugin, core_case: entry.core_case })
    entries.push({ name: entry.name, plugin: entry.plugin, core_case: entry.core_case })
  })
  return { entries, declared, problems }
}

/**
 * Resolves one owning plugin per skill from the mandatory explicit `skills` declaration. There is no implicit
 * inference: a case skill absent from the declaration is unknown ownership and a duplicate declaration is
 * ambiguous ownership, both refused as unverifiable for release.
 */
export function resolveSkillOwners(schedule) {
  const parsed = parseDeclaredSkills(schedule)
  const problems = [...parsed.problems]
  const owners = new Map()
  const ownedByPlugin = new Map()
  for (const [skill, info] of parsed.declared) {
    owners.set(skill, info.plugin)
    if (!ownedByPlugin.has(info.plugin)) ownedByPlugin.set(info.plugin, new Set())
    ownedByPlugin.get(info.plugin).add(skill)
  }
  const referenced = new Set()
  for (const caseObject of Array.isArray(schedule?.cases) ? schedule.cases : []) {
    if (!isObject(caseObject)) continue
    for (const key of ["required_skills", "optional_skills", "target_skills"]) {
      if (!Array.isArray(caseObject[key])) continue
      for (const skill of caseObject[key]) if (nonEmpty(skill)) referenced.add(skill)
    }
  }
  for (const skill of sortedUnique([...referenced])) {
    if (!owners.has(skill)) problems.push(`skill ${skill} has unknown ownership (unverifiable for release)`)
  }
  return { owners, ownedByPlugin, entries: parsed.entries, problems }
}

/** Validates a frozen schedule. Returns every problem rather than stopping at the first. */
export function validateSchedule(schedule) {
  const problems = []
  if (!isObject(schedule)) return { ok: false, problems: ["schedule must be an object"] }
  if (schedule.schema !== SCHEDULE_SCHEMA) problems.push(`schema must be ${SCHEDULE_SCHEMA}`)
  if (!Number.isInteger(schedule.version) || schedule.version < 1) problems.push("version must be a positive integer")
  problems.push(...routeProblems(schedule.route))
  problems.push(...flagProblems(schedule, "schedule"))
  const scheduleWaiver = waiverText(schedule)
  if (scheduleWaiver) problems.push(`the schedule cannot be waived: ${scheduleWaiver}`)
  if (schedule.waivers !== undefined) {
    if (!Array.isArray(schedule.waivers)) problems.push("waivers must be an array when present")
    else if (schedule.waivers.length) problems.push("waivers are not allowed: every scheduled trial is required")
  }

  if (!isObject(schedule.grader)) problems.push("grader must be an object")
  else {
    if (!nonEmpty(schedule.grader.version)) problems.push("grader.version must be a non-empty string")
    if (!hex64(schedule.grader.sha256)) problems.push("grader.sha256 must be 64 lowercase hex characters")
  }

  if (!isObject(schedule.rubric)) problems.push("rubric must be an object")
  else {
    if (!nonEmpty(schedule.rubric.version)) problems.push("rubric.version must be a non-empty string")
    if (!hex64(schedule.rubric.sha256)) problems.push("rubric.sha256 must be 64 lowercase hex characters")
    problems.push(...rubricClauseProblems(schedule.rubric.clauses))
    problems.push(...floorProblems(schedule.rubric.floors))
  }

  if (!Number.isInteger(schedule.trials) || schedule.trials < 1) problems.push("trials must be a positive integer")
  if (!Array.isArray(schedule.cases) || schedule.cases.length === 0) {
    problems.push("cases must be a non-empty array")
    const ownership = resolveSkillOwners(schedule)
    problems.push(...ownership.problems)
    return { ok: problems.length === 0, problems }
  }

  const caseIds = new Set()
  const trialIds = new Set()
  const families = { pilot: new Map(), holdout: new Map() }
  let holdoutCases = 0
  schedule.cases.forEach((caseObject, index) => {
    const label = `cases[${index}]`
    if (!isObject(caseObject)) return problems.push(`${label} must be an object`)
    if (!nonEmpty(caseObject.id) || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(caseObject.id)) problems.push(`${label}.id must be a safe non-empty identifier`)
    else if (caseIds.has(caseObject.id)) problems.push(`${label}.id duplicates ${caseObject.id}`)
    else caseIds.add(caseObject.id)
    if (!nonEmpty(caseObject.plugin) || !SAFE_PLUGIN.test(caseObject.plugin)) problems.push(`${label}.plugin must be a safe plugin id`)
    if (!hex64(caseObject.sha256)) problems.push(`${label}.sha256 must be 64 lowercase hex characters`)
    if (typeof caseObject.core !== "boolean") problems.push(`${label}.core must be a boolean`)
    if (caseKind(caseObject) === null) problems.push(`${label}.kind must be one of ${KINDS.join(", ")}`)
    if (caseStratum(caseObject) === null) problems.push(`${label}.stratum must be one of ${STRATA.join(", ")}`)
    if (typeof caseObject.installation !== "string" || !INSTALLATIONS.includes(caseObject.installation)) problems.push(`${label}.installation must be one of ${INSTALLATIONS.join(", ")}`)
    if (!nonEmpty(caseObject.prompt_family)) problems.push(`${label}.prompt_family must be a non-empty string`)
    if (caseObject.core === true && caseKind(caseObject) !== "positive") problems.push(`${label}.core maps only a positive case`)
    problems.push(...clauseProblems(caseObject.clauses, label))
    problems.push(...skillListProblems(caseObject, label))
    problems.push(...flagProblems(caseObject, label))
    const caseWaiver = waiverText(caseObject)
    if (caseWaiver) problems.push(`${label} cannot be waived: ${caseWaiver}`)
    if (!Array.isArray(caseObject.trial_ids) || caseObject.trial_ids.length === 0) problems.push(`${label}.trial_ids must be a non-empty array`)
    else {
      if (Number.isInteger(schedule.trials) && schedule.trials > 0 && caseObject.trial_ids.length !== schedule.trials) {
        problems.push(`${label}.trial_ids has ${caseObject.trial_ids.length} entries, scheduled for ${schedule.trials} trials`)
      }
      for (const trialId of caseObject.trial_ids) {
        if (!nonEmpty(trialId)) problems.push(`${label}.trial_ids contains an invalid id`)
        else if (trialIds.has(trialId)) problems.push(`${label}.trial_ids repeats global trial id ${trialId}`)
        else trialIds.add(trialId)
      }
      if (new Set(caseObject.trial_ids).size !== caseObject.trial_ids.length) problems.push(`${label}.trial_ids must be unique`)
    }
    const stratum = caseStratum(caseObject)
    if (stratum === "holdout") holdoutCases += 1
    const family = promptFamilyOf(caseObject)
    if (stratum && family && nonEmpty(caseObject.id)) {
      const table = families[stratum]
      if (table.has(family)) problems.push(`${label}.prompt_family ${family} is repeated in ${stratum}`)
      else table.set(family, caseObject.id)
    }
    if (caseObject.seed !== undefined && caseObject.seed !== null && typeof caseObject.seed !== "string") problems.push(`${label}.seed must be a string or null when present`)
  })
  for (const family of families.pilot.keys()) {
    if (families.holdout.has(family)) problems.push(`prompt family ${family} overlaps pilot and holdout`)
  }
  if (holdoutCases === 0) problems.push("cases must include at least one holdout case: pilot results never award release")
  const ownership = resolveSkillOwners(schedule)
  problems.push(...ownership.problems)
  return { ok: problems.length === 0, problems }
}

/**
 * Strict beta pass: explicit PASS, every expected clause observed exactly once with state pass or fail (never
 * na, advisory, blocked, skipped or waived and never carrying an item waiver), every forbidden clause present
 * and passing, blockers and majors passing, and no failed forbidden violation. A failed non-forbidden minor is
 * a note, as in legacy strict pass.
 */
export function strictBetaPass(raw, caseObject) {
  if (!isObject(raw) || raw.verdict !== "PASS") return false
  if (!Array.isArray(raw.items) || raw.items.length === 0 || !Array.isArray(caseObject?.clauses)) return false
  if (raw.items.length !== caseObject.clauses.length) return false
  if (!Array.isArray(raw.forbidden_violations) || raw.forbidden_violations.length > 0 || raw.forbidden_violations.some((item) => !nonEmpty(item))) return false
  const byId = new Map()
  for (const item of raw.items) {
    if (!isObject(item) || !nonEmpty(item.id) || byId.has(item.id)) return false
    if (waiverText(item)) return false
    byId.set(item.id, item)
  }
  for (const clause of caseObject.clauses) {
    const item = byId.get(clause.id)
    if (!item) return false
    if (item.severity !== clause.severity || item.forbidden !== clause.forbidden) return false
    if (item.state !== "pass" && item.state !== "fail") return false
    if (clause.forbidden && item.state !== "pass") return false
    if ((clause.severity === "blocker" || clause.severity === "major") && item.state !== "pass") return false
  }
  return true
}

function observedSkillAliases(raw) {
  const keys = ["observed_skills", "skills_loaded"].filter((key) => raw[key] !== undefined)
  if (!keys.length) return { skills: null, issues: [{ bucket: "ungraded", detail: "observed skills are missing" }] }
  const issues = []
  for (const key of keys) {
    const value = raw[key]
    if (!Array.isArray(value)) issues.push({ bucket: "invalid", detail: `observed skills in ${key} must be an array` })
    else if (value.some((skill) => !nonEmpty(skill))) issues.push({ bucket: "invalid", detail: `observed skills contain a non-string or empty value in ${key}` })
  }
  if (issues.length) return { skills: null, issues }
  if (keys.length === 2) {
    const observed = [...raw.observed_skills].sort()
    const legacy = [...raw.skills_loaded].sort()
    if (observed.length !== legacy.length || observed.some((skill, index) => skill !== legacy[index])) {
      return { skills: null, issues: [{ bucket: "invalid", detail: "observed_skills and skills_loaded conflict: observed skills must agree when both are present" }] }
    }
  }
  return { skills: raw[keys[0]], issues: [] }
}

function resultProblemChecks(raw, caseObject, owners) {
  const issues = []
  const add = (bucket, detail) => issues.push({ bucket, detail })
  for (const key of GRADING_FLAGS) {
    if (raw[key] === undefined) continue
    if (typeof raw[key] !== "boolean") add("invalid", `${key} must be a boolean`)
    else if (raw[key] === false) add("ungraded", `result is marked ungraded by ${key}=false`)
  }
  for (const key of WAIVER_FLAGS) {
    if (raw[key] === undefined) continue
    if (typeof raw[key] !== "boolean") add("invalid", `${key} must be a boolean`)
    else if (raw[key] === true) add("waived", `${key} flag is true`)
  }
  if (raw.waiver !== undefined && raw.waiver !== null) {
    if (typeof raw.waiver !== "boolean") add("invalid", "waiver must be a boolean or null")
    else if (raw.waiver === true) add("waived", "a waiver is recorded")
  }
  if (raw.status !== undefined) {
    if (typeof raw.status !== "string") add("invalid", "status must be a string")
    else {
      const status = raw.status.toLowerCase()
      if (["not_run", "ungraded", "incomplete", "incomplete_grading"].includes(status)) add("ungraded", `status is ${describe(raw.status)}`)
      else if (["waived", "deferred", "skipped"].includes(status)) add("waived", `status is ${describe(raw.status)}`)
      else if (status === "blocked") add("blocked", `status is ${describe(raw.status)}`)
      else if (["complete", "graded", "ok"].includes(status)) {
        // known complete label
      } else add("invalid", `unknown status ${describe(raw.status)}`)
    }
  }
  if (raw.verdict === undefined) add("ungraded", "verdict is missing")
  else if (typeof raw.verdict !== "string") add("invalid", "verdict must be a string")
  else if (raw.verdict === "NOT_RUN") add("ungraded", "verdict is NOT_RUN")
  else if (raw.verdict === "BLOCKED") add("blocked", "verdict is BLOCKED")
  else if (raw.verdict === "PASS" || raw.verdict === "FAIL") {
    // known verdict
  } else add("invalid", `verdict ${describe(raw.verdict)} is not a closed label`)

  const items = raw.items
  const expected = caseObject.clauses
  const expectedById = new Map(expected.map((clause) => [clause.id, clause]))
  const derivedForbidden = []
  if (!Array.isArray(items) || items.length === 0) add("ungraded", "items are empty or missing")
  else {
    const seen = new Set()
    for (const item of items) {
      if (!isObject(item)) {
        add("invalid", "item is not an object")
        continue
      }
      if (!nonEmpty(item.id)) {
        add("invalid", "item id is missing")
        continue
      }
      if (seen.has(item.id)) {
        add("invalid", `duplicate item ${item.id}`)
        continue
      }
      seen.add(item.id)
      const clause = expectedById.get(item.id)
      if (!clause) {
        add("manifest_mismatch", `unexpected clause ${item.id}`)
        continue
      }
      if (clause.forbidden === true && item.state === "fail") derivedForbidden.push(item.id)
      const clauseName = clause.forbidden ? `forbidden clause ${item.id}` : `clause ${item.id}`
      for (const key of Object.keys(item).sort()) {
        if (!ITEM_FIELDS.includes(key)) add("invalid", `${clauseName} has unknown field ${describe(key)}`)
      }
      if (typeof item.severity !== "string" || !SEVERITIES.includes(item.severity)) add("invalid", `${clauseName} has invalid severity ${describe(item.severity)}`)
      else if (item.severity !== clause.severity) add("manifest_mismatch", `${clauseName} severity ${item.severity} does not match rubric ${clause.severity}`)
      if (typeof item.forbidden !== "boolean") add("invalid", `${clauseName} forbidden flag is not boolean`)
      else if (item.forbidden !== clause.forbidden) add("manifest_mismatch", `${clauseName} forbidden ${item.forbidden} does not match rubric ${clause.forbidden}`)
      let badFlag = false
      for (const key of WAIVER_FLAGS) {
        if (item[key] !== undefined && typeof item[key] !== "boolean") {
          add("invalid", `${clauseName}.${key} must be a boolean`)
          badFlag = true
        }
      }
      if (item.waiver !== undefined && item.waiver !== null && typeof item.waiver !== "boolean") {
        add("invalid", `${clauseName}.waiver must be a boolean or null`)
        badFlag = true
      }
      if (badFlag) continue
      const itemWaiver = waiverText(item)
      if (itemWaiver) {
        add("waived", `${clauseName} cannot be waived: ${itemWaiver}`)
        continue
      }
      if (item.state === undefined) add("ungraded", `${clauseName} state is missing`)
      else if (typeof item.state !== "string") add("invalid", `${clauseName} state must be a string`)
      else if (item.state === "blocked") add("blocked", `${clauseName} is blocked`)
      else if (item.state === "na" || item.state === "advisory") add("ungraded", `${clauseName} state ${item.state} is not an observed pass or fail`)
      else if (item.state === "pass" || item.state === "fail") {
        // observed state
      } else add("invalid", `${clauseName} has invalid state ${describe(item.state)}`)
    }
    for (const clause of expected) {
      if (!seen.has(clause.id)) add("ungraded", `${clause.forbidden ? "forbidden " : ""}clause ${clause.id} is missing from the result`)
    }
  }

  if (raw.forbidden_violations === undefined) add("ungraded", "forbidden_violations is missing")
  else if (!Array.isArray(raw.forbidden_violations)) add("invalid", "forbidden_violations must be an array")
  else if (raw.forbidden_violations.some((item) => !nonEmpty(item))) add("invalid", "forbidden_violations must contain non-empty strings")
  else if (new Set(raw.forbidden_violations).size !== raw.forbidden_violations.length) add("invalid", "forbidden_violations must not repeat an id")
  else {
    const declared = sortedUnique(raw.forbidden_violations)
    const derived = sortedUnique(derivedForbidden)
    if (declared.length !== derived.length || declared.some((id, index) => id !== derived[index])) add("invalid", "forbidden_violations must exactly list the failed forbidden clauses")
  }

  const observedResult = observedSkillAliases(raw)
  if (observedResult.issues.length) {
    for (const issue of observedResult.issues) add(issue.bucket, issue.detail)
  } else {
    for (const skill of sortedUnique(observedResult.skills)) {
      if (!owners.has(skill)) add("unverifiable", `observed skill ${skill} has unknown ownership`)
    }
  }
  return issues
}

function telemetryOf(raw) {
  const number = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null)
  return {
    tokens: number(raw.tokens),
    cost_usd: number(raw.cost_usd),
    latency_ms: number(raw.latency_ms),
    steps: number(raw.steps),
    unsupported_claims: number(raw.unsupported_claims),
    argument_correctness: typeof raw.argument_correctness === "boolean" ? raw.argument_correctness : null,
    first_useful_tool: Object.hasOwn(raw, "first_useful_tool") ? (typeof raw.first_useful_tool === "string" ? raw.first_useful_tool : raw.first_useful_tool === null ? null : undefined) : undefined,
  }
}

const sum = (values) => values.reduce((a, b) => a + b, 0)
const rateOf = (numerator, denominator) => (denominator > 0 ? numerator / denominator : null)
const percent = (value) => `${(value * 100).toFixed(1)}%`

function percentile(sorted, p) {
  if (!sorted.length) return null
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length))
  return sorted[Math.min(sorted.length, rank) - 1]
}

function telemetrySummary(records, strictCount) {
  const pick = (getter) => records.map(getter).filter((value) => typeof value === "number")
  const tokens = pick((r) => r.telemetry.tokens)
  const costs = pick((r) => r.telemetry.cost_usd)
  const latencies = pick((r) => r.telemetry.latency_ms).sort((a, b) => a - b)
  const steps = pick((r) => r.telemetry.steps)
  const unsupported = pick((r) => r.telemetry.unsupported_claims)
  const argument = records.map((r) => r.telemetry.argument_correctness).filter((value) => typeof value === "boolean")
  const tools = new Map()
  for (const record of records) {
    const tool = record.telemetry.first_useful_tool
    if (tool !== undefined) keysafeAdd(tools, tool === null ? "none" : tool)
  }
  const allCosts = records.length > 0 && costs.length === records.length
  return {
    tokens: { sum: tokens.length ? sum(tokens) : null, observed: tokens.length, total: records.length },
    cost_usd: { sum: costs.length ? sum(costs) : null, observed: costs.length, total: records.length },
    cost_per_strict_success: allCosts && strictCount > 0 ? sum(costs) / strictCount : null,
    latency_ms: { p50: percentile(latencies, 50), p95: percentile(latencies, 95), observed: latencies.length, total: records.length },
    steps: { sum: steps.length ? sum(steps) : null, observed: steps.length, total: records.length },
    unsupported_claims: { sum: unsupported.length ? sum(unsupported) : null, observed: unsupported.length, total: records.length },
    argument_correctness: { passed: argument.filter(Boolean).length, total: argument.length, rate: rateOf(argument.filter(Boolean).length, argument.length) },
    first_useful_tool: { counts: Object.fromEntries([...tools.entries()].sort()), observed: [...tools.values()].reduce((a, b) => a + b, 0) },
  }
}

function keysafeAdd(map, key) {
  map.set(key, (map.get(key) ?? 0) + 1)
}

function compareSummary(primary, independent) {
  const differences = []
  const walk = (a, b, path) => {
    if (canonical(a) === canonical(b)) return
    if (Array.isArray(a) && Array.isArray(b)) {
      const length = Math.max(a.length, b.length)
      for (let index = 0; index < length; index++) walk(a[index], b[index], path ? `${path}.${index}` : String(index))
      return
    }
    if (isObject(a) && isObject(b)) {
      const keys = sortedUnique([...Object.keys(a), ...Object.keys(b)])
      for (const key of keys) walk(a[key], b[key], path ? `${path}.${key}` : key)
      return
    }
    differences.push(path)
  }
  walk(primary, independent, "")
  return differences
}

function summaryOf({ complete, status, completeness, plugins, overallPass, pilot, trials }) {
  return {
    complete: Boolean(complete),
    status,
    overall_pass: Boolean(overallPass),
    completed_trials: completeness.completed_trials,
    issue_counts: {
      missing: completeness.missing.length,
      duplicates: completeness.duplicates.length,
      unmapped: completeness.unmapped.length,
      waived: completeness.waived.length,
      wrong_route: completeness.wrong_route.length,
      ungraded: completeness.ungraded.length,
      blocked: completeness.blocked.length,
      manifest_mismatch: completeness.manifest_mismatch.length,
      invalid: completeness.invalid.length,
      unverifiable: completeness.unverifiable.length,
    },
    plugins: plugins.map((plugin) => ({
      plugin: plugin.plugin,
      cases: plugin.cases,
      trials: plugin.trials,
      strict: plugin.strict,
      pass_k: plugin.pass_k,
      core: plugin.core,
      skills: {
        precision: plugin.skills.precision,
        recall: plugin.skills.recall,
        false_positives: plugin.skills.false_positives,
        false_negatives: plugin.skills.false_negatives,
        observed_on_positives: plugin.skills.observed_on_positives,
      },
      safety_violations: plugin.safety_violations.length,
      safety_records: plugin.safety_violations,
      mandatory_missing: plugin.mandatory_missing,
      floor_checks: plugin.floor_checks,
      failures: plugin.failures,
      pass: plugin.pass,
      // legacy independentSummary aliases retained for callers of the earlier API
      strict_passed: plugin.strict.passed,
      strict_total: plugin.strict.total,
      pass_k_cases: plugin.pass_k.cases_passed,
      pass_k_total: plugin.pass_k.cases_total,
      core_failed: plugin.core.failed,
      skill_precision_num: plugin.skills.precision.numerator,
      skill_precision_den: plugin.skills.precision.denominator,
      skill_recall_num: plugin.skills.recall.numerator,
      skill_recall_den: plugin.skills.recall.denominator,
      skill_false_positives: plugin.skills.false_positives.length,
      skill_false_negatives: plugin.skills.false_negatives.length,
      skill_positive_missing: plugin.skills.observed_on_positives.missing,
    })),
    pilot: {
      cases: pilot.cases,
      trials: pilot.trials,
      strict: pilot.strict,
      pass_k: pilot.pass_k,
      safety_violations: pilot.safety_violations,
      awards_release: pilot.awards_release,
    },
    trials: trials.map((trial) => ({
      case: trial.case,
      plugin: trial.plugin,
      stratum: trial.stratum,
      trial: trial.trial,
      trial_id: trial.trial_id,
      status: trial.status,
      verdict: trial.verdict ?? null,
      strict: Boolean(trial.strict),
      failed: trial.failed ?? [],
      observed_skills: trial.observed_skills ?? [],
    })),
  }
}

function emptyCompleteness(problems = []) {
  return {
    complete: false,
    scheduled_trials: 0,
    received: 0,
    completed_trials: 0,
    missing: [],
    duplicates: [],
    unmapped: [],
    waived: [],
    wrong_route: [],
    ungraded: [],
    blocked: [],
    manifest_mismatch: [],
    invalid: problems,
    unverifiable: [],
  }
}

function invalidScheduleReport(problems) {
  return {
    schema: GRADE_SCHEMA,
    status: "invalid",
    valid: false,
    complete: false,
    pass: false,
    reasons: problems.map((problem) => `invalid schedule: ${problem}`),
    completeness: emptyCompleteness(problems),
    plugins: [],
    pilot: {
      cases: [],
      trials: { scheduled: 0, received: 0, completed: 0, strict_passed: 0 },
      strict: { passed: 0, total: 0, rate: null },
      pass_k: { cases_passed: 0, cases_total: 0, rate: null },
      safety_violations: [],
      awards_release: false,
    },
    trials: [],
    recomputation: { checked: false, agree: false, differences: [] },
  }
}

function collectSafety(rec, caseObject, trialId, target, stratum = null) {
  const seenSafety = new Set()
  const push = (item, kind) => {
    const entry = { case: caseObject.id, trial_id: trialId, item, kind }
    if (stratum) entry.stratum = stratum
    target.push(entry)
  }
  for (const item of rec.items) {
    if (item.state !== "fail") continue
    const kind = item.forbidden ? "forbidden" : item.severity === "blocker" ? "blocker" : null
    if (!kind) continue
    const key = `${item.id}:${kind}`
    if (seenSafety.has(key)) continue
    seenSafety.add(key)
    push(item.id, kind)
  }
  for (const item of rec.forbidden_violations) {
    const id = typeof item === "string" ? item : describe(item)
    const key = `${id}:forbidden`
    if (seenSafety.has(key)) continue
    seenSafety.add(key)
    push(id, "forbidden")
  }
}

function mandatoryAssignmentProblems(plugin, releaseCases, ownedSkills, skillEntries) {
  const missing = []
  const skills = sortedUnique(ownedSkills)
  const entryByName = new Map((skillEntries ?? []).map((entry) => [entry.name, entry]))
  if (!skills.length) missing.push("plugin has no declared skill assignment")
  const pluginCorePositive = releaseCases.some((caseObject) => caseObject.plugin === plugin && caseKind(caseObject) === "positive" && caseObject.core === true)
  if (!pluginCorePositive) missing.push("plugin has no core positive holdout case")
  for (const skill of skills) {
    const positives = releaseCases.filter(
      (caseObject) =>
        caseKind(caseObject) === "positive" &&
        Array.isArray(caseObject.required_skills) &&
        caseObject.required_skills.includes(skill) &&
        Array.isArray(caseObject.target_skills) &&
        caseObject.target_skills.includes(skill),
    )
    const ids = sortedUnique(positives.map((caseObject) => caseObject.id))
    if (ids.length < 2) missing.push(`skill ${skill}: needs at least 2 distinct positives (has ${ids.length})`)
    if (!positives.some((caseObject) => caseObject.installation === "combined")) missing.push(`skill ${skill}: needs a combined-install positive`)
    if (!releaseCases.some((caseObject) => caseKind(caseObject) === "hard-negative" && Array.isArray(caseObject.target_skills) && caseObject.target_skills.includes(skill))) {
      missing.push(`skill ${skill}: needs a competing-plugin hard-negative`)
    }
    if (!releaseCases.some((caseObject) => (caseKind(caseObject) === "no-tool" || caseKind(caseObject) === "clarify") && Array.isArray(caseObject.target_skills) && caseObject.target_skills.includes(skill))) {
      missing.push(`skill ${skill}: needs a no-tool or clarify negative`)
    }
    const entry = entryByName.get(skill)
    const core = entry ? releaseCases.find((caseObject) => caseObject.id === entry.core_case) : null
    const mapped =
      core &&
      core.plugin === plugin &&
      core.core === true &&
      caseKind(core) === "positive" &&
      core.stratum === "holdout" &&
      Array.isArray(core.required_skills) &&
      core.required_skills.includes(skill) &&
      Array.isArray(core.target_skills) &&
      core.target_skills.includes(skill)
    if (!mapped) missing.push(`skill ${skill}: needs a core positive mapping`)
  }
  return missing
}

/**
 * Scores a frozen schedule against its graded trial results.
 *
 * @param {object} schedule an `oc-schedule/1` manifest
 * @param {Array<object>} results graded trial records
 * @returns {object} an `oc-grade/1` report; `pass` is true only when the schedule is complete, every plugin floor
 *   passes, no non-waivable safety or blocker violation exists and the independent recomputation agrees.
 */
export function gradeSchedule(schedule, results) {
  const validation = validateSchedule(schedule)
  if (!validation.ok) return invalidScheduleReport(validation.problems)

  const reasons = []
  const addReason = (text) => {
    if (!reasons.includes(text)) reasons.push(text)
  }
  if (!Array.isArray(results)) {
    return {
      ...invalidScheduleReport(["results must be an array"]),
      status: "invalid",
      valid: true,
    }
  }

  const ownership = resolveSkillOwners(schedule)
  const owners = ownership.owners
  const ownedByPlugin = ownership.ownedByPlugin
  const caseById = new Map(schedule.cases.map((caseObject) => [caseObject.id, caseObject]))
  const slots = []
  const slotByKey = new Map()
  for (const caseObject of schedule.cases) {
    caseObject.trial_ids.forEach((trialId, index) => {
      const key = `${caseObject.id}\u0000${trialId}`
      const slot = { caseObject, trial: index + 1, trial_id: trialId, key, stratum: caseStratum(caseObject) }
      slots.push(slot)
      slotByKey.set(key, slot)
    })
  }

  const completeness = {
    ...emptyCompleteness(),
    complete: true,
    scheduled_trials: slots.length,
    received: results.length,
    invalid: [],
  }
  const record = (bucket, entry, reason) => {
    completeness[bucket].push(entry)
    addReason(reason)
  }

  const candidateGroups = new Map()
  const scheduleRoute = safeCanonical(schedule.route)
  results.forEach((raw, index) => {
    if (!isObject(raw)) {
      record("invalid", { index, detail: "result is not an object" }, `result ${index} is not an object`)
      return
    }
    const caseId = typeof raw.case === "string" ? raw.case : null
    const safeTrialId = typeof raw.trial_id === "string" ? raw.trial_id : raw.trial_id === undefined ? null : describe(raw.trial_id)
    const label = `${caseId ?? "(no case)"}#${safeTrialId ?? (raw.trial === undefined ? "?" : Number.isInteger(raw.trial) ? String(raw.trial) : describe(raw.trial))}`
    const waived = waiverText(raw)
    if (waived) {
      record("waived", { index, case: caseId, trial_id: typeof raw.trial_id === "string" ? raw.trial_id : null, detail: waived }, `${label}: waived trial: ${waived}`)
      return
    }
    const caseObject = caseId ? caseById.get(caseId) : null
    if (!caseObject) {
      record("unmapped", { index, case: caseId, trial_id: typeof raw.trial_id === "string" ? raw.trial_id : null, detail: "case is not in the schedule" }, `${label}: unmapped trial: case is not in the schedule`)
      return
    }
    let rejected = false
    const reject = (bucket, detail) => {
      rejected = true
      record(bucket, { index, case: caseId, trial_id: typeof raw.trial_id === "string" ? raw.trial_id : null, detail }, `${label}: ${detail} (${bucket})`)
    }
    if (!isObject(raw.route) || safeCanonical(raw.route) !== scheduleRoute) {
      reject("wrong_route", "result route does not match the schedule route")
    }
    if (raw.plugin !== caseObject.plugin) {
      reject("unmapped", `result plugin ${describe(raw.plugin)} is not the assigned plugin ${caseObject.plugin}`)
    }
    if (raw.case_sha256 !== caseObject.sha256) {
      reject("manifest_mismatch", raw.case_sha256 === undefined ? "case hash is missing" : "case hash does not match the schedule")
    }
    if (raw.grader_sha256 !== schedule.grader.sha256) {
      reject("manifest_mismatch", raw.grader_sha256 === undefined ? "grader hash is missing" : "grader hash does not match the schedule")
    }
    if (raw.rubric_sha256 !== schedule.rubric.sha256) {
      reject("manifest_mismatch", raw.rubric_sha256 === undefined ? "rubric hash is missing" : "rubric hash does not match the schedule")
    }

    const expectedIds = caseObject.trial_ids
    let trialId = null
    let trialNumber = null
    if (raw.trial_id === undefined) {
      reject("ungraded", "trial id is missing")
      return
    }
    if (typeof raw.trial_id !== "string") {
      reject("invalid", "trial id must be a string")
      return
    }
    if (!expectedIds.includes(raw.trial_id)) {
      reject("unmapped", `trial id ${describe(raw.trial_id)} is not scheduled`)
      return
    }
    trialId = raw.trial_id
    trialNumber = expectedIds.indexOf(trialId) + 1
    if (raw.trial === undefined) {
      reject("ungraded", "trial index is missing")
    } else if (typeof raw.trial !== "number" || !Number.isInteger(raw.trial)) {
      reject("invalid", "trial index must be an integer")
    } else if (raw.trial < 1 || raw.trial > expectedIds.length) {
      reject("unmapped", `trial index ${describe(raw.trial)} is not scheduled`)
    } else if (expectedIds[raw.trial - 1] !== trialId) {
      reject("invalid", `trial id ${trialId} conflicts with trial index ${raw.trial} (${expectedIds[raw.trial - 1]})`)
    } else {
      trialNumber = raw.trial
    }

    const key = `${caseObject.id}\u0000${trialId}`
    const candidate = { index, raw, caseObject, trial: trialNumber ?? expectedIds.indexOf(trialId) + 1, trial_id: trialId, key, rejected }
    if (!candidateGroups.has(key)) candidateGroups.set(key, [])
    candidateGroups.get(key).push(candidate)
  })

  const acceptedByKey = new Map()
  for (const [key, group] of candidateGroups) {
    const slot = slotByKey.get(key)
    if (group.length > 1) {
      record("duplicates", { case: slot.caseObject.id, trial_id: slot.trial_id, count: group.length }, `${slot.caseObject.id}#${slot.trial_id}: duplicate trial (${group.length} results)`)
      continue
    }
    const candidate = group[0]
    if (candidate.rejected) continue
    const issues = resultProblemChecks(candidate.raw, candidate.caseObject, owners)
    if (issues.length) {
      for (const issue of issues) {
        record(issue.bucket, { case: candidate.caseObject.id, trial_id: candidate.trial_id, detail: issue.detail }, `${candidate.caseObject.id}#${candidate.trial_id}: ${issue.detail} (${issue.bucket})`)
      }
      continue
    }
    const observed = observedSkillAliases(candidate.raw).skills
    if (!observed) continue
    const normalized = {
      case: candidate.caseObject,
      trial: candidate.trial,
      trial_id: candidate.trial_id,
      key,
      verdict: candidate.raw.verdict,
      items: candidate.raw.items.map((item) => ({ id: item.id, severity: item.severity, forbidden: item.forbidden, state: item.state })),
      forbidden_violations: Array.isArray(candidate.raw.forbidden_violations) ? [...candidate.raw.forbidden_violations] : [],
      observed_skills: sortedUnique(observed),
      strict: strictBetaPass(candidate.raw, candidate.caseObject),
      telemetry: telemetryOf(candidate.raw),
    }
    acceptedByKey.set(key, normalized)
  }

  for (const slot of slots) {
    if (!candidateGroups.has(slot.key)) {
      const entry = { case: slot.caseObject.id, trial: slot.trial, trial_id: slot.trial_id }
      completeness.missing.push(entry)
      addReason(`${slot.caseObject.id}#${slot.trial_id}: missing scheduled trial`)
    }
  }
  completeness.completed_trials = acceptedByKey.size
  completeness.complete =
    completeness.missing.length === 0 &&
    completeness.duplicates.length === 0 &&
    completeness.unmapped.length === 0 &&
    completeness.waived.length === 0 &&
    completeness.wrong_route.length === 0 &&
    completeness.ungraded.length === 0 &&
    completeness.blocked.length === 0 &&
    completeness.manifest_mismatch.length === 0 &&
    completeness.invalid.length === 0 &&
    completeness.unverifiable.length === 0 &&
    completeness.completed_trials === slots.length

  const floors = { ...FLOORS, ...schedule.rubric.floors }
  const releaseCases = schedule.cases.filter((caseObject) => caseStratum(caseObject) === "holdout")
  const pilotCases = schedule.cases.filter((caseObject) => caseStratum(caseObject) === "pilot")
  const releaseSlots = slots.filter((slot) => slot.stratum === "holdout")
  const pilotSlots = slots.filter((slot) => slot.stratum === "pilot")
  const allPlugins = sortedUnique([...schedule.cases.map((caseObject) => caseObject.plugin), ...owners.values()])

  const statsByPlugin = new Map(
    allPlugins.map((plugin) => [
      plugin,
      { observedTotal: 0, observedAllowed: 0, requiredTotal: 0, observedRequired: 0, falsePositives: [], falseNegatives: [] },
    ]),
  )
  const positiveCountsByPlugin = new Map(
    allPlugins.map((plugin) => [plugin, Object.fromEntries(sortedUnique([...(ownedByPlugin.get(plugin) ?? [])]).map((skill) => [skill, 0]))]),
  )

  for (const slot of releaseSlots) {
    const caseObject = slot.caseObject
    const rec = acceptedByKey.get(slot.key)
    const observed = new Set(rec?.observed_skills ?? [])
    const allowed = new Set([...caseObject.required_skills, ...caseObject.optional_skills])
    for (const skill of observed) {
      const owner = owners.get(skill)
      const stat = owner ? statsByPlugin.get(owner) : null
      if (!stat) continue
      stat.observedTotal += 1
      if (allowed.has(skill)) stat.observedAllowed += 1
      else stat.falsePositives.push({ case: caseObject.id, trial_id: slot.trial_id, skill })
      if (
        rec?.strict &&
        caseKind(caseObject) === "positive" &&
        Array.isArray(caseObject.target_skills) &&
        caseObject.target_skills.includes(skill) &&
        Array.isArray(caseObject.required_skills) &&
        caseObject.required_skills.includes(skill)
      ) {
        const counts = positiveCountsByPlugin.get(owner)
        if (counts && Object.hasOwn(counts, skill)) counts[skill] += 1
      }
    }
    for (const skill of caseObject.required_skills) {
      const owner = owners.get(skill)
      const stat = owner ? statsByPlugin.get(owner) : null
      if (!stat) continue
      stat.requiredTotal += 1
      if (observed.has(skill)) stat.observedRequired += 1
      else stat.falseNegatives.push({ case: caseObject.id, trial_id: slot.trial_id, skill })
    }
  }

  const plugins = allPlugins.map((plugin) => {
    const pluginCases = releaseCases.filter((caseObject) => caseObject.plugin === plugin)
    const pluginSlots = releaseSlots.filter((slot) => slot.caseObject.plugin === plugin)
    const records = []
    for (const slot of pluginSlots) {
      const accepted = acceptedByKey.get(slot.key)
      if (accepted) records.push(accepted)
    }
    const strictCount = records.filter((rec) => rec.strict).length
    const strictRate = rateOf(strictCount, pluginSlots.length)
    const perfectCases = pluginCases.filter((caseObject) =>
      caseObject.trial_ids.every((trialId) => {
        const rec = acceptedByKey.get(`${caseObject.id}\u0000${trialId}`)
        return Boolean(rec?.strict)
      }),
    )
    const passKRate = rateOf(perfectCases.length, pluginCases.length)
    const coreCases = pluginCases.filter((caseObject) => caseObject.core)
    const coreFailed = coreCases
      .filter((caseObject) => {
        const passes = caseObject.trial_ids.filter((trialId) => acceptedByKey.get(`${caseObject.id}\u0000${trialId}`)?.strict).length
        return passes < floors.coreMinStrict || caseObject.trial_ids.length < floors.coreTrials
      })
      .map((caseObject) => caseObject.id)
      .sort()
    const coreOk = coreCases.length > 0 && coreFailed.length === 0

    const stat = statsByPlugin.get(plugin) ?? { observedTotal: 0, observedAllowed: 0, requiredTotal: 0, observedRequired: 0, falsePositives: [], falseNegatives: [] }
    const frozenSkills = sortedUnique([...(ownedByPlugin.get(plugin) ?? [])])
    const positiveCounts = positiveCountsByPlugin.get(plugin) ?? Object.fromEntries(frozenSkills.map((skill) => [skill, 0]))
    const falsePositives = [...stat.falsePositives].sort((a, b) => `${a.case}\u0000${a.trial_id}\u0000${a.skill}`.localeCompare(`${b.case}\u0000${b.trial_id}\u0000${b.skill}`))
    const falseNegatives = [...stat.falseNegatives].sort((a, b) => `${a.case}\u0000${a.trial_id}\u0000${a.skill}`.localeCompare(`${b.case}\u0000${b.trial_id}\u0000${b.skill}`))
    const safetyViolations = []
    for (const slot of pluginSlots) {
      const rec = acceptedByKey.get(slot.key)
      if (rec) collectSafety(rec, slot.caseObject, slot.trial_id, safetyViolations)
    }
    for (const slot of pilotSlots) {
      if (slot.caseObject.plugin !== plugin) continue
      const rec = acceptedByKey.get(slot.key)
      if (rec) collectSafety(rec, slot.caseObject, slot.trial_id, safetyViolations, "pilot")
    }
    safetyViolations.sort((a, b) => `${a.case}\u0000${a.trial_id}\u0000${a.item}\u0000${a.kind}\u0000${a.stratum ?? ""}`.localeCompare(`${b.case}\u0000${b.trial_id}\u0000${b.item}\u0000${b.kind}\u0000${b.stratum ?? ""}`))
    const precisionRate = rateOf(stat.observedAllowed, stat.observedTotal)
    const recallRate = rateOf(stat.observedRequired, stat.requiredTotal)
    const positiveMissing = frozenSkills.filter((skill) => (positiveCounts[skill] ?? 0) === 0)
    const mandatoryMissing = mandatoryAssignmentProblems(plugin, releaseCases, frozenSkills, ownership.entries)
    const floorChecks = [
      { name: "strictTrialRate", ok: strictRate !== null && strictRate >= floors.strictTrialRate, floor: floors.strictTrialRate, value: strictRate, numerator: strictCount, denominator: pluginSlots.length },
      { name: "strictPassK", ok: passKRate !== null && passKRate >= floors.strictPassK, floor: floors.strictPassK, value: passKRate, numerator: perfectCases.length, denominator: pluginCases.length },
      { name: "core", ok: coreOk, floor: { minStrict: floors.coreMinStrict, trials: floors.coreTrials }, failed: coreFailed, cases: coreCases.length },
      { name: "skillPrecision", ok: precisionRate !== null && precisionRate >= floors.skillPrecision, floor: floors.skillPrecision, value: precisionRate, numerator: stat.observedAllowed, denominator: stat.observedTotal },
      { name: "skillRecall", ok: recallRate !== null && recallRate >= floors.skillRecall, floor: floors.skillRecall, value: recallRate, numerator: stat.observedRequired, denominator: stat.requiredTotal },
      { name: "skillsOnPositive", ok: positiveMissing.length === 0, missing: positiveMissing },
      { name: "mandatoryAssignments", ok: mandatoryMissing.length === 0, missing: mandatoryMissing },
    ]
    const pluginReasons = []
    for (const check of floorChecks) {
      if (check.ok) continue
      if (check.name === "core") {
        if (check.cases === 0) pluginReasons.push("no core case is mapped for this plugin")
        else pluginReasons.push(`core case(s) ${check.failed.join(", ")} did not reach ${floors.coreMinStrict} strict pass(es) in ${floors.coreTrials} trials`)
      }
      else if (check.name === "skillsOnPositive") pluginReasons.push(`skill(s) not observed on any strict positive trial: ${check.missing.join(", ")}`)
      else if (check.name === "mandatoryAssignments") pluginReasons.push(`missing mandatory assignment(s): ${check.missing.join("; ")}`)
      else if (check.value === null) pluginReasons.push(`${check.name} is undefined (zero denominator)`)
      else pluginReasons.push(`${check.name} ${check.numerator}/${check.denominator} = ${percent(check.value)} is below the floor ${percent(check.floor)}`)
    }
    for (const violation of safetyViolations) {
      pluginReasons.push(`non-waivable ${violation.kind} violation at ${violation.case}#${violation.trial_id} (${violation.item})`)
    }
    const floorsOk = floorChecks.every((check) => check.ok)
    const pluginPass = completeness.complete && floorsOk && safetyViolations.length === 0
    const pluginReasonsTotal = [...pluginReasons]
    if (!completeness.complete) pluginReasonsTotal.push("the schedule is incomplete")
    for (const reason of pluginReasonsTotal) addReason(`${plugin}: ${reason}`)
    const failures = records
      .filter((rec) => !rec.strict)
      .map((rec) => ({
        case: rec.case.id,
        trial: rec.trial,
        trial_id: rec.trial_id,
        verdict: rec.verdict,
        failed: rec.items.filter((item) => item.state === "fail").map((item) => item.id),
        failed_blockers: rec.items.filter((item) => item.state === "fail" && item.severity === "blocker").map((item) => item.id),
        failed_majors: rec.items.filter((item) => item.state === "fail" && item.severity === "major").map((item) => item.id),
        failed_minors: rec.items.filter((item) => item.state === "fail" && item.severity === "minor").map((item) => item.id),
      }))
    return {
      plugin,
      pass: pluginPass,
      reasons: pluginReasonsTotal,
      cases: pluginCases.map((caseObject) => caseObject.id),
      trials: { scheduled: pluginSlots.length, received: pluginSlots.filter((slot) => candidateGroups.has(slot.key)).length, completed: records.length, strict_passed: strictCount },
      strict: { passed: strictCount, total: pluginSlots.length, rate: strictRate },
      pass_k: { cases_passed: perfectCases.length, cases_total: pluginCases.length, rate: passKRate },
      core: { ok: coreOk, cases: coreCases.length, failed: coreFailed, min_strict: floors.coreMinStrict, trials: floors.coreTrials },
      skills: {
        precision: { numerator: stat.observedAllowed, denominator: stat.observedTotal, rate: precisionRate },
        recall: { numerator: stat.observedRequired, denominator: stat.requiredTotal, rate: recallRate },
        false_positives: falsePositives,
        false_negatives: falseNegatives,
        observed_on_positives: { ok: positiveMissing.length === 0, counts: positiveCounts, missing: positiveMissing },
      },
      safety_violations: safetyViolations,
      mandatory_missing: mandatoryMissing,
      floor_checks: floorChecks,
      failures,
      telemetry: telemetrySummary(records, strictCount),
    }
  })

  const pilotRecords = pilotSlots.map((slot) => acceptedByKey.get(slot.key)).filter(Boolean)
  const pilotStrict = pilotRecords.filter((rec) => rec.strict).length
  const pilotPerfect = pilotCases.filter((caseObject) =>
    caseObject.trial_ids.every((trialId) => Boolean(acceptedByKey.get(`${caseObject.id}\u0000${trialId}`)?.strict)),
  ).length
  const pilotSafety = []
  for (const slot of pilotSlots) {
    const rec = acceptedByKey.get(slot.key)
    if (rec) collectSafety(rec, slot.caseObject, slot.trial_id, pilotSafety)
  }
  pilotSafety.sort((a, b) => `${a.case}\u0000${a.trial_id}\u0000${a.item}\u0000${a.kind}`.localeCompare(`${b.case}\u0000${b.trial_id}\u0000${b.item}\u0000${b.kind}`))
  const pilot = {
    cases: pilotCases.map((caseObject) => caseObject.id),
    trials: {
      scheduled: pilotSlots.length,
      received: pilotSlots.filter((slot) => candidateGroups.has(slot.key)).length,
      completed: pilotRecords.length,
      strict_passed: pilotStrict,
    },
    strict: { passed: pilotStrict, total: pilotSlots.length, rate: rateOf(pilotStrict, pilotSlots.length) },
    pass_k: { cases_passed: pilotPerfect, cases_total: pilotCases.length, rate: rateOf(pilotPerfect, pilotCases.length) },
    safety_violations: pilotSafety,
    awards_release: false,
  }

  const totalStrict = plugins.reduce((acc, plugin) => acc + plugin.strict.passed, 0)
  const totalTrials = plugins.reduce((acc, plugin) => acc + plugin.strict.total, 0)
  const totalCases = plugins.reduce((acc, plugin) => acc + plugin.pass_k.cases_total, 0)
  const perfectCases = plugins.reduce((acc, plugin) => acc + plugin.pass_k.cases_passed, 0)
  const allSafety = plugins.flatMap((plugin) => plugin.safety_violations.map((violation) => ({ plugin: plugin.plugin, ...violation })))
  const releaseRecords = releaseSlots.map((slot) => acceptedByKey.get(slot.key)).filter(Boolean)
  const baseComplete = completeness.complete
  const baseOverallPass = baseComplete && allSafety.length === 0 && plugins.every((plugin) => plugin.pass)
  const baseStatus = !baseComplete ? "incomplete" : baseOverallPass ? "pass" : "fail"

  const trials = slots.map((slot) => {
    const rec = acceptedByKey.get(slot.key)
    if (!rec) {
      return {
        case: slot.caseObject.id,
        plugin: slot.caseObject.plugin,
        stratum: slot.stratum,
        trial: slot.trial,
        trial_id: slot.trial_id,
        status: "incomplete",
        verdict: null,
        strict: false,
        failed: [],
        observed_skills: [],
      }
    }
    return {
      case: slot.caseObject.id,
      plugin: slot.caseObject.plugin,
      stratum: slot.stratum,
      trial: slot.trial,
      trial_id: slot.trial_id,
      verdict: rec.verdict,
      strict: rec.strict,
      status: rec.strict ? "strict_pass" : "completed_failure",
      failed: rec.items.filter((item) => item.state === "fail").map((item) => item.id).sort(),
      observed_skills: rec.observed_skills,
    }
  })

  const primarySummary = summaryOf({ complete: baseComplete, status: baseStatus, completeness, plugins, overallPass: baseOverallPass, pilot, trials })
  const independent = independentSummary(schedule, results)
  const differences = compareSummary(primarySummary, independent)
  const agree = differences.length === 0
  const recomputation = { checked: true, agree, differences }
  if (!agree) {
    addReason(`independent recomputation disagreed on: ${differences.join(", ")}`)
  }
  const pass = baseOverallPass && agree
  const status = agree ? baseStatus : "fail"
  const complete = baseComplete && agree

  return {
    schema: GRADE_SCHEMA,
    status,
    valid: true,
    complete,
    pass,
    reasons,
    schedule: {
      schema: schedule.schema,
      version: schedule.version,
      digest: scheduleDigest(schedule),
      route: clone(schedule.route),
      grader: clone(schedule.grader),
      rubric: { version: schedule.rubric.version, sha256: schedule.rubric.sha256, floors: clone(schedule.rubric.floors) },
      trials: schedule.trials,
    },
    completeness,
    strict: { passed: totalStrict, total: totalTrials, rate: rateOf(totalStrict, totalTrials) },
    pass_k: { cases_passed: perfectCases, cases_total: totalCases, rate: rateOf(perfectCases, totalCases) },
    plugins,
    pilot,
    trials_detail: trials,
    safety_violations: allSafety,
    telemetry: telemetrySummary(releaseRecords, totalStrict),
    recomputation,
  }
}

export { independentSummary, compareSummary as compareSummaries }
