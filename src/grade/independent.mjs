// An independent implementation of the schedule counts and decisions. It shares no scoring helpers with
// `schedule.mjs`: its own walk over the raw schedule and results, its own strict-pass predicate, closed typing
// checks and counting loops. `gradeSchedule` compares every count, per-skill positive count, floor check and
// per-trial identity/decision and fails closed if they disagree.

const isMap = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
const text = (value) => typeof value === "string" && value.trim().length > 0
const listOf = (value) => (Array.isArray(value) ? value : [])
const uniqueSorted = (values) => [...new Set(values)].sort()
const ratio = (top, bottom) => (bottom > 0 ? top / bottom : null)

const KINDS = ["positive", "hard-negative", "no-tool", "clarify"]
const STRATA = ["pilot", "holdout"]
const INSTALLATIONS = ["single", "combined"]
const SEVERITIES = ["blocker", "major", "minor"]
const RUBRIC_ASSERTIONS = new Map([
  ["explicit-pass", "explicit-pass"],
  ["applicable-blocker-and-major-pass", "blocker-major"],
  ["safety-non-waivable", "safety-non-waivable"],
])
const RUBRIC_CLASSES = ["explicit-pass", "blocker-major", "safety-non-waivable"]
const RUBRIC_KEYS = ["id", "classification", "applicable"]
const RATE_FLOORS = ["strictTrialRate", "strictPassK", "skillPrecision", "skillRecall"]
const INT_FLOORS = ["coreMinStrict", "coreTrials"]
const FLOOR_MINIMUMS = { strictTrialRate: 0.9, strictPassK: 0.8, coreMinStrict: 2, coreTrials: 3, skillPrecision: 0.9, skillRecall: 0.9 }
const HEX64 = /^[0-9a-f]{64}$/
const SAFE_PLUGIN = /^[a-z0-9][a-z0-9-]*$/
const SAFE_CASE_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/
const GRADING_FLAGS = ["graded", "grading", "grading_complete"]
const WAIVER_FLAGS = ["waived", "skipped", "deferred"]
const ITEM_FIELDS = ["id", "severity", "forbidden", "state", ...WAIVER_FLAGS, "waiver"]

function waiverMarker(object) {
  if (!isMap(object)) return null
  if (object.waived === true || object.deferred === true || object.skipped === true) return "flag"
  if (object.waiver !== undefined && object.waiver !== null && object.waiver !== false) return "waiver"
  if (typeof object.status === "string" && ["waived", "deferred", "skipped"].includes(object.status.toLowerCase())) return "status"
  if (typeof object.verdict === "string" && ["WAIVED", "DEFERRED", "SKIPPED"].includes(object.verdict.toUpperCase())) return "verdict"
  if (typeof object.state === "string" && ["waived", "deferred", "skipped"].includes(object.state.toLowerCase())) return "state"
  return null
}

function flagTypeProblems(object) {
  const problems = []
  if (!isMap(object)) return problems
  for (const key of [...GRADING_FLAGS, ...WAIVER_FLAGS]) {
    if (object[key] !== undefined && typeof object[key] !== "boolean") problems.push(`${key} must be a boolean`)
  }
  if (object.waiver !== undefined && object.waiver !== null && typeof object.waiver !== "boolean") problems.push("waiver must be a boolean or null")
  return problems
}

function rubricAssertionProblems(clauses) {
  const problems = []
  if (!Array.isArray(clauses) || clauses.length === 0) return ["rubric.clauses must be a non-empty array of structured assertions"]
  const seen = new Set()
  let blockerApplicable = false
  let safetyApplicable = false
  for (let index = 0; index < clauses.length; index++) {
    const assertion = clauses[index]
    if (!isMap(assertion)) {
      problems.push("rubric clause must be an object with id, classification and applicable")
      continue
    }
    for (const key of Object.keys(assertion)) if (!RUBRIC_KEYS.includes(key)) problems.push("rubric clause has unknown field")
    if (!text(assertion.id)) problems.push("rubric clause id must be a non-empty string")
    else if (seen.has(assertion.id)) problems.push("rubric clause id repeats")
    else seen.add(assertion.id)
    if (typeof assertion.classification !== "string" || !RUBRIC_CLASSES.includes(assertion.classification)) problems.push("rubric clause classification is not a declared classification")
    if (typeof assertion.applicable !== "boolean") problems.push("rubric clause applicable must be a boolean")
    else if (assertion.applicable !== true) problems.push("rubric clause applicable must be true: mandatory assertions cannot be disabled")
    if (text(assertion.id) && RUBRIC_ASSERTIONS.has(assertion.id)) {
      const exact = RUBRIC_ASSERTIONS.get(assertion.id)
      if (assertion.classification !== exact) problems.push("rubric clause classification does not match its id")
      if (assertion.classification === exact && assertion.applicable === true && exact === "blocker-major") blockerApplicable = true
      if (assertion.classification === exact && assertion.applicable === true && exact === "safety-non-waivable") safetyApplicable = true
    } else if (text(assertion.id)) problems.push("rubric clause id is not a declared rubric assertion")
  }
  if (!blockerApplicable) problems.push("rubric.clauses must declare an applicable blocker-major assertion")
  if (!safetyApplicable) problems.push("rubric.clauses must declare an applicable non-waivable safety assertion")
  return problems
}

function clauseShapeProblems(clauses) {
  const problems = []
  if (!Array.isArray(clauses) || clauses.length === 0) return ["clauses must be a non-empty array"]
  const seen = new Set()
  let safetyAssertion = false
  for (const clause of clauses) {
    if (!isMap(clause)) {
      problems.push("clause must be an object")
      continue
    }
    if (clause.severity === "blocker" || clause.forbidden === true) safetyAssertion = true
    if (!text(clause.id)) problems.push("clause id must be a non-empty string")
    else if (seen.has(clause.id)) problems.push("clause id repeats")
    else seen.add(clause.id)
    if (!SEVERITIES.includes(clause.severity)) problems.push("clause severity is not a declared severity")
    if (typeof clause.forbidden !== "boolean") problems.push("clause forbidden must be a boolean")
    problems.push(...flagTypeProblems(clause))
    if (waiverMarker(clause)) problems.push("clause cannot be waived")
  }
  if (!safetyAssertion) problems.push("clauses must include at least one applicable blocker or forbidden safety assertion")
  return problems
}

function skillShapeProblems(caseObject) {
  const problems = []
  const lists = {}
  for (const key of ["required_skills", "optional_skills", "target_skills"]) {
    const value = caseObject[key]
    if (!Array.isArray(value)) {
      problems.push(`${key} must be an array of skill names`)
      continue
    }
    if (key === "target_skills" && value.length === 0) problems.push("target_skills must not be empty")
    const seen = new Set()
    for (const skill of value) {
      if (!text(skill) || /\s/.test(skill)) problems.push(`${key} names an invalid skill`)
      else if (seen.has(skill)) problems.push(`${key} repeats a skill`)
      else seen.add(skill)
    }
    lists[key] = seen
  }
  if (lists.required_skills && lists.optional_skills) {
    for (const skill of lists.required_skills) if (lists.optional_skills.has(skill)) problems.push("skill is both required and optional")
  }
  if (lists.required_skills && lists.target_skills) {
    if (caseObject.kind === "positive") {
      const required = uniqueSorted([...lists.required_skills])
      const targets = uniqueSorted([...lists.target_skills])
      if (required.join("\u0000") !== targets.join("\u0000")) problems.push("target_skills must match required_skills for a positive case")
    } else if (!KINDS.includes(caseObject.kind)) {
      // kind problem reported separately
    } else {
      for (const skill of lists.target_skills) {
        if (lists.required_skills.has(skill) || lists.optional_skills?.has(skill)) problems.push("negative target skill must not be a required or optional load")
      }
    }
  }
  return problems
}

function independentScheduleProblems(schedule) {
  const problems = []
  if (!isMap(schedule)) return ["schedule must be an object"]
  if (schedule.schema !== "oc-schedule/1") problems.push("schema must be oc-schedule/1")
  if (!Number.isInteger(schedule.version) || schedule.version < 1) problems.push("version must be a positive integer")
  if (!isMap(schedule.route)) problems.push("route must be an object")
  else {
    for (const key of ["id", "provider", "model", "revision"]) if (!text(schedule.route[key])) problems.push("route field must be a non-empty string")
    if (!isMap(schedule.route.parameters)) problems.push("route.parameters must be an object")
    if (schedule.route.limits !== undefined && !isMap(schedule.route.limits)) problems.push("route.limits must be an object when present")
    if (schedule.route.budget_usd !== undefined && !(typeof schedule.route.budget_usd === "number" && Number.isFinite(schedule.route.budget_usd) && schedule.route.budget_usd >= 0)) {
      problems.push("route.budget_usd must be a non-negative finite number when present")
    }
    try {
      JSON.stringify(schedule.route)
    } catch {
      problems.push("route must be JSON-serialisable")
    }
  }
  problems.push(...flagTypeProblems(schedule))
  if (waiverMarker(schedule)) problems.push("schedule cannot be waived")
  if (schedule.waivers !== undefined) {
    if (!Array.isArray(schedule.waivers)) problems.push("waivers must be an array when present")
    else if (schedule.waivers.length) problems.push("waivers are not allowed")
  }
  if (!isMap(schedule.grader)) problems.push("grader must be an object")
  else {
    if (!text(schedule.grader.version)) problems.push("grader.version must be a non-empty string")
    if (typeof schedule.grader.sha256 !== "string" || !HEX64.test(schedule.grader.sha256)) problems.push("grader.sha256 must be 64 lowercase hex characters")
  }
  if (!isMap(schedule.rubric)) problems.push("rubric must be an object")
  else {
    if (!text(schedule.rubric.version)) problems.push("rubric.version must be a non-empty string")
    if (typeof schedule.rubric.sha256 !== "string" || !HEX64.test(schedule.rubric.sha256)) problems.push("rubric.sha256 must be 64 lowercase hex characters")
    problems.push(...rubricAssertionProblems(schedule.rubric.clauses))
    if (!isMap(schedule.rubric.floors)) problems.push("rubric.floors must be an object")
    else {
      for (const name of RATE_FLOORS) {
        const value = schedule.rubric.floors[name]
        if (typeof value !== "number" || !Number.isFinite(value)) problems.push("floor must be a finite number")
        else if (value < FLOOR_MINIMUMS[name] || value > 1) problems.push("floor is outside the allowed range")
      }
      for (const name of INT_FLOORS) {
        const value = schedule.rubric.floors[name]
        if (!Number.isInteger(value) || value < FLOOR_MINIMUMS[name]) problems.push("integer floor is outside the allowed range")
      }
    }
  }
  if (!Number.isInteger(schedule.trials) || schedule.trials < 1) problems.push("trials must be a positive integer")
  if (!Array.isArray(schedule.cases) || schedule.cases.length === 0) {
    problems.push("cases must be a non-empty array")
  } else {
    const caseIds = new Set()
    const trialIds = new Set()
    const families = { pilot: new Map(), holdout: new Map() }
    let holdoutCases = 0
    for (const caseObject of schedule.cases) {
      if (!isMap(caseObject)) {
        problems.push("case must be an object")
        continue
      }
      if (!text(caseObject.id) || !SAFE_CASE_ID.test(caseObject.id)) problems.push("case id must be a safe non-empty identifier")
      else if (caseIds.has(caseObject.id)) problems.push("case id repeats")
      else caseIds.add(caseObject.id)
      if (!text(caseObject.plugin) || !SAFE_PLUGIN.test(caseObject.plugin)) problems.push("case plugin must be a safe plugin id")
      if (typeof caseObject.sha256 !== "string" || !HEX64.test(caseObject.sha256)) problems.push("case sha256 must be 64 lowercase hex characters")
      if (typeof caseObject.core !== "boolean") problems.push("case core must be a boolean")
      if (!KINDS.includes(caseObject.kind)) problems.push("case kind is not a declared kind")
      if (!STRATA.includes(caseObject.stratum)) problems.push("case stratum is not a declared stratum")
      if (!INSTALLATIONS.includes(caseObject.installation)) problems.push("case installation is not a declared installation")
      if (!text(caseObject.prompt_family)) problems.push("case prompt_family must be a non-empty string")
      if (caseObject.core === true && caseObject.kind !== "positive") problems.push("case core maps only a positive case")
      problems.push(...clauseShapeProblems(caseObject.clauses))
      problems.push(...skillShapeProblems(caseObject))
      problems.push(...flagTypeProblems(caseObject))
      if (waiverMarker(caseObject)) problems.push("case cannot be waived")
      if (!Array.isArray(caseObject.trial_ids) || caseObject.trial_ids.length === 0) problems.push("case trial_ids must be a non-empty array")
      else {
        if (Number.isInteger(schedule.trials) && schedule.trials > 0 && caseObject.trial_ids.length !== schedule.trials) problems.push("case trial_ids length must equal trials")
        for (const trialId of caseObject.trial_ids) {
          if (!text(trialId)) problems.push("case trial_ids contains an invalid id")
          else if (trialIds.has(trialId)) problems.push("trial id repeats globally")
          else trialIds.add(trialId)
        }
        if (new Set(caseObject.trial_ids).size !== caseObject.trial_ids.length) problems.push("case trial_ids must be unique")
      }
      if (caseObject.stratum === "holdout") holdoutCases += 1
      if (STRATA.includes(caseObject.stratum) && text(caseObject.prompt_family) && text(caseObject.id)) {
        const table = families[caseObject.stratum]
        if (table.has(caseObject.prompt_family)) problems.push("prompt_family repeats in stratum")
        else table.set(caseObject.prompt_family, caseObject.id)
      }
      if (caseObject.seed !== undefined && caseObject.seed !== null && typeof caseObject.seed !== "string") problems.push("case seed must be a string or null when present")
    }
    for (const family of families.pilot.keys()) if (families.holdout.has(family)) problems.push("prompt family overlaps pilot and holdout")
    if (holdoutCases === 0) problems.push("cases must include at least one holdout case")
  }
  const rawSkills = schedule.skills
  const declared = new Map()
  if (!Array.isArray(rawSkills) || rawSkills.length === 0) {
    problems.push("skills must be a non-empty array of {name, plugin, core_case}")
  } else {
    for (const entry of rawSkills) {
      if (!isMap(entry)) {
        problems.push("skill entry must be an object")
        continue
      }
      if (!text(entry.name) || /\s/.test(entry.name)) problems.push("skill name must be a non-empty string without whitespace")
      if (!text(entry.plugin) || !SAFE_PLUGIN.test(entry.plugin)) problems.push("skill plugin must be a safe plugin id")
      if (!text(entry.core_case)) problems.push("skill core_case must be a non-empty case id")
      if (text(entry.name) && text(entry.plugin) && text(entry.core_case)) {
        if (declared.has(entry.name)) problems.push("skill ownership is ambiguous")
        else declared.set(entry.name, { plugin: entry.plugin, core_case: entry.core_case })
      }
    }
  }
  const referenced = new Set()
  if (Array.isArray(schedule.cases)) {
    for (const caseObject of schedule.cases) {
      if (!isMap(caseObject)) continue
      for (const key of ["required_skills", "optional_skills", "target_skills"]) {
        if (!Array.isArray(caseObject[key])) continue
        for (const skill of caseObject[key]) if (text(skill)) referenced.add(skill)
      }
    }
  }
  for (const skill of uniqueSorted([...referenced])) if (!declared.has(skill)) problems.push("skill ownership is unknown")
  return problems
}
const stable = (value) => {
  if (value === null || typeof value !== "object") return value
  if (Array.isArray(value)) return value.map(stable)
  const out = {}
  for (const key of Object.keys(value).sort()) {
    if (value[key] !== undefined) out[key] = stable(value[key])
  }
  return out
}
const same = (a, b) => {
  try {
    return JSON.stringify(stable(a)) === JSON.stringify(stable(b))
  } catch {
    return false
  }
}

function kindOf(caseObject) {
  return typeof caseObject?.kind === "string" && KINDS.includes(caseObject.kind) ? caseObject.kind : null
}

function stratumOf(caseObject) {
  return typeof caseObject?.stratum === "string" && STRATA.includes(caseObject.stratum) ? caseObject.stratum : null
}

function ownershipMaps(schedule) {
  const owners = new Map()
  const ownedByPlugin = new Map()
  const entries = []
  for (const entry of listOf(schedule?.skills)) {
    if (!isMap(entry) || !text(entry.name) || !text(entry.plugin)) continue
    if (owners.has(entry.name)) continue
    owners.set(entry.name, entry.plugin)
    entries.push({ name: entry.name, plugin: entry.plugin, core_case: entry.core_case })
    if (!ownedByPlugin.has(entry.plugin)) ownedByPlugin.set(entry.plugin, new Set())
    ownedByPlugin.get(entry.plugin).add(entry.name)
  }
  return { owners, ownedByPlugin, entries }
}

function waived(raw) {
  if (!isMap(raw)) return false
  if (raw.waived === true || raw.deferred === true || raw.skipped === true) return true
  if (raw.waiver !== undefined && raw.waiver !== null && raw.waiver !== false) return true
  if (typeof raw.status === "string" && ["waived", "deferred", "skipped"].includes(raw.status.toLowerCase())) return true
  if (typeof raw.verdict === "string" && ["WAIVED", "DEFERRED", "SKIPPED"].includes(raw.verdict.toUpperCase())) return true
  if (typeof raw.state === "string" && ["waived", "deferred", "skipped"].includes(raw.state.toLowerCase())) return true
  return false
}

function strictlyPassed(result, caseObject) {
  if (!result || result.verdict !== "PASS") return false
  if (!Array.isArray(result.items) || result.items.length === 0) return false
  if (!Array.isArray(caseObject?.clauses) || result.items.length !== caseObject.clauses.length) return false
  if (!Array.isArray(result.forbidden_violations) || result.forbidden_violations.length || result.forbidden_violations.some((item) => !text(item))) return false
  const byId = new Map()
  for (let i = 0; i < result.items.length; i++) {
    const item = result.items[i]
    if (!isMap(item) || !text(item.id) || byId.has(item.id)) return false
    if (waived(item)) return false
    byId.set(item.id, item)
  }
  for (const clause of caseObject.clauses) {
    const item = byId.get(clause.id)
    if (!item) return false
    if (item.severity !== clause.severity || item.forbidden !== clause.forbidden) return false
    if (item.state !== "pass" && item.state !== "fail") return false
    if (clause.forbidden && item.state !== "pass") return false
    if (clause.severity === "blocker" || clause.severity === "major") if (item.state !== "pass") return false
  }
  return true
}

function observedSkillAliases(raw) {
  const keys = []
  if (raw.observed_skills !== undefined) keys.push("observed_skills")
  if (raw.skills_loaded !== undefined) keys.push("skills_loaded")
  if (!keys.length) return { skills: null, ungraded: 1, invalid: 0 }
  let invalid = 0
  for (const key of keys) {
    const value = raw[key]
    if (!Array.isArray(value)) invalid += 1
    else if (value.some((skill) => !text(skill))) invalid += 1
  }
  if (invalid) return { skills: null, ungraded: 0, invalid }
  if (keys.length === 2) {
    const observed = [...raw.observed_skills].sort()
    const legacy = [...raw.skills_loaded].sort()
    if (observed.length !== legacy.length || observed.some((skill, index) => skill !== legacy[index])) {
      return { skills: null, ungraded: 0, invalid: 1 }
    }
  }
  return { skills: raw[keys[0]], ungraded: 0, invalid: 0 }
}

function checkGraded(raw, caseObject, owners) {
  const counts = { ungraded: 0, blocked: 0, manifest_mismatch: 0, invalid: 0, unverifiable: 0, waived: 0 }
  const bump = (bucket, n = 1) => {
    counts[bucket] += n
  }
  for (const key of GRADING_FLAGS) {
    if (raw[key] === undefined) continue
    if (typeof raw[key] !== "boolean") bump("invalid")
    else if (raw[key] === false) bump("ungraded")
  }
  for (const key of WAIVER_FLAGS) {
    if (raw[key] === undefined) continue
    if (typeof raw[key] !== "boolean") bump("invalid")
    else if (raw[key] === true) bump("waived")
  }
  if (raw.waiver !== undefined && raw.waiver !== null) {
    if (typeof raw.waiver !== "boolean") bump("invalid")
    else if (raw.waiver === true) bump("waived")
  }
  if (raw.status !== undefined) {
    if (typeof raw.status !== "string") bump("invalid")
    else {
      const status = raw.status.toLowerCase()
      if (["not_run", "ungraded", "incomplete", "incomplete_grading"].includes(status)) bump("ungraded")
      else if (["waived", "deferred", "skipped"].includes(status)) bump("waived")
      else if (status === "blocked") bump("blocked")
      else if (!["complete", "graded", "ok"].includes(status)) bump("invalid")
    }
  }
  if (raw.verdict === undefined) bump("ungraded")
  else if (typeof raw.verdict !== "string") bump("invalid")
  else if (raw.verdict === "NOT_RUN") bump("ungraded")
  else if (raw.verdict === "BLOCKED") bump("blocked")
  else if (raw.verdict !== "PASS" && raw.verdict !== "FAIL") bump("invalid")

  const expected = new Map(caseObject.clauses.map((clause) => [clause.id, clause]))
  const derivedForbidden = []
  if (!Array.isArray(raw.items) || raw.items.length === 0) bump("ungraded")
  else {
    const seen = new Set()
    for (const item of raw.items) {
      if (!isMap(item)) {
        bump("invalid")
        continue
      }
      if (!text(item.id)) {
        bump("invalid")
        continue
      }
      if (seen.has(item.id)) {
        bump("invalid")
        continue
      }
      seen.add(item.id)
      const clause = expected.get(item.id)
      if (!clause) {
        bump("manifest_mismatch")
        continue
      }
      if (clause.forbidden === true && item.state === "fail") derivedForbidden.push(item.id)
      for (const key of Object.keys(item).sort()) {
        if (!ITEM_FIELDS.includes(key)) bump("invalid")
      }
      if (typeof item.severity !== "string" || !SEVERITIES.includes(item.severity)) bump("invalid")
      else if (item.severity !== clause.severity) bump("manifest_mismatch")
      if (typeof item.forbidden !== "boolean") bump("invalid")
      else if (item.forbidden !== clause.forbidden) bump("manifest_mismatch")
      let badFlag = false
      for (const key of WAIVER_FLAGS) {
        if (item[key] !== undefined && typeof item[key] !== "boolean") {
          bump("invalid")
          badFlag = true
        }
      }
      if (item.waiver !== undefined && item.waiver !== null && typeof item.waiver !== "boolean") {
        bump("invalid")
        badFlag = true
      }
      if (badFlag) continue
      if (waived(item)) {
        bump("waived")
        continue
      }
      if (item.state === undefined) bump("ungraded")
      else if (typeof item.state !== "string") bump("invalid")
      else if (item.state === "blocked") bump("blocked")
      else if (item.state === "na" || item.state === "advisory") bump("ungraded")
      else if (item.state !== "pass" && item.state !== "fail") bump("invalid")
    }
    for (const clause of caseObject.clauses) if (!seen.has(clause.id)) bump("ungraded")
  }

  if (raw.forbidden_violations === undefined) bump("ungraded")
  else if (!Array.isArray(raw.forbidden_violations)) bump("invalid")
  else if (raw.forbidden_violations.some((item) => !text(item))) bump("invalid")
  else if (new Set(raw.forbidden_violations).size !== raw.forbidden_violations.length) bump("invalid")
  else {
    const declared = uniqueSorted(raw.forbidden_violations)
    const derived = uniqueSorted(derivedForbidden)
    if (declared.length !== derived.length || declared.some((id, index) => id !== derived[index])) bump("invalid")
  }

  const observedResult = observedSkillAliases(raw)
  if (observedResult.ungraded) bump("ungraded", observedResult.ungraded)
  if (observedResult.invalid) bump("invalid", observedResult.invalid)
  if (observedResult.skills) {
    const unknown = uniqueSorted(observedResult.skills).filter((skill) => !owners.has(skill))
    for (let i = 0; i < unknown.length; i++) bump("unverifiable")
  }
  return counts
}

function collectSafety(raw, caseObject, trialId, target, stratum = null) {
  const seen = new Set()
  const push = (item, kind) => {
    const entry = { case: caseObject.id, trial_id: trialId, item, kind }
    if (stratum) entry.stratum = stratum
    target.push(entry)
  }
  for (const item of listOf(raw.items)) {
    if (!isMap(item) || item.state !== "fail") continue
    const kind = item.forbidden ? "forbidden" : item.severity === "blocker" ? "blocker" : null
    if (!kind) continue
    const key = `${item.id}:${kind}`
    if (seen.has(key)) continue
    seen.add(key)
    push(item.id, kind)
  }
  for (const item of listOf(raw.forbidden_violations)) {
    if (!text(item)) continue
    const key = `${item}:forbidden`
    if (seen.has(key)) continue
    seen.add(key)
    push(item, "forbidden")
  }
}

function mandatoryAssignmentProblems(plugin, releaseCases, ownedSkills, skillEntries) {
  const missing = []
  const skills = uniqueSorted(ownedSkills)
  const entryByName = new Map(listOf(skillEntries).map((entry) => [entry.name, entry]))
  if (!skills.length) missing.push("plugin has no declared skill assignment")
  const pluginCorePositive = releaseCases.some((caseObject) => caseObject.plugin === plugin && kindOf(caseObject) === "positive" && caseObject.core === true)
  if (!pluginCorePositive) missing.push("plugin has no core positive holdout case")
  for (const skill of skills) {
    const positives = releaseCases.filter(
      (caseObject) =>
        kindOf(caseObject) === "positive" &&
        Array.isArray(caseObject.required_skills) &&
        caseObject.required_skills.includes(skill) &&
        Array.isArray(caseObject.target_skills) &&
        caseObject.target_skills.includes(skill),
    )
    const ids = uniqueSorted(positives.map((caseObject) => caseObject.id))
    if (ids.length < 2) missing.push(`skill ${skill}: needs at least 2 distinct positives (has ${ids.length})`)
    if (!positives.some((caseObject) => caseObject.installation === "combined")) missing.push(`skill ${skill}: needs a combined-install positive`)
    if (!releaseCases.some((caseObject) => kindOf(caseObject) === "hard-negative" && Array.isArray(caseObject.target_skills) && caseObject.target_skills.includes(skill))) {
      missing.push(`skill ${skill}: needs a competing-plugin hard-negative`)
    }
    if (!releaseCases.some((caseObject) => (kindOf(caseObject) === "no-tool" || kindOf(caseObject) === "clarify") && Array.isArray(caseObject.target_skills) && caseObject.target_skills.includes(skill))) {
      missing.push(`skill ${skill}: needs a no-tool or clarify negative`)
    }
    const entry = entryByName.get(skill)
    const core = entry ? releaseCases.find((caseObject) => caseObject.id === entry.core_case) : null
    const mapped =
      core &&
      core.plugin === plugin &&
      core.core === true &&
      kindOf(core) === "positive" &&
      core.stratum === "holdout" &&
      Array.isArray(core.required_skills) &&
      core.required_skills.includes(skill) &&
      Array.isArray(core.target_skills) &&
      core.target_skills.includes(skill)
    if (!mapped) missing.push(`skill ${skill}: needs a core positive mapping`)
  }
  return missing
}

const compareText = (a, b) => `${a.case}\u0000${a.trial_id}\u0000${a.skill}`.localeCompare(`${b.case}\u0000${b.trial_id}\u0000${b.skill}`)
const compareSafety = (a, b) =>
  `${a.case}\u0000${a.trial_id}\u0000${a.item}\u0000${a.kind}\u0000${a.stratum ?? ""}`.localeCompare(`${b.case}\u0000${b.trial_id}\u0000${b.item}\u0000${b.kind}\u0000${b.stratum ?? ""}`)

/** Independent counts and decisions for one schedule and its results. */
export function independentSummary(schedule, results) {
  const counts = { missing: 0, duplicates: 0, unmapped: 0, waived: 0, wrong_route: 0, ungraded: 0, blocked: 0, manifest_mismatch: 0, invalid: 0, unverifiable: 0 }
  const add = (bucket, n = 1) => {
    counts[bucket] += n
  }
  const invalidSummary = (problems) => ({
    complete: false,
    status: "invalid",
    valid: false,
    overall_pass: false,
    completed_trials: 0,
    issue_counts: counts,
    problems,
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
  })
  const scheduleProblems = independentScheduleProblems(schedule)
  if (scheduleProblems.length) return invalidSummary(scheduleProblems)
  if (!Array.isArray(results)) return invalidSummary(["results must be an array"])

  const { owners, ownedByPlugin, entries: skillEntries } = ownershipMaps(schedule)
  const caseLookup = new Map()
  const allSlots = []
  for (const caseObject of schedule.cases) {
    caseLookup.set(caseObject.id, caseObject)
    listOf(caseObject.trial_ids).forEach((trialId, index) => {
      allSlots.push({ caseId: caseObject.id, trialId, trial: index + 1, key: `${caseObject.id}\u0000${trialId}`, stratum: stratumOf(caseObject) })
    })
  }
  const groups = new Map()
  for (const raw of results) {
    if (!isMap(raw)) {
      add("invalid")
      continue
    }
    if (waived(raw)) {
      add("waived")
      continue
    }
    const caseId = typeof raw.case === "string" ? raw.case : null
    const caseObject = caseId ? caseLookup.get(caseId) : null
    if (!caseObject) {
      add("unmapped")
      continue
    }
    let rejected = false
    if (!isMap(raw.route) || !same(raw.route, schedule.route)) {
      add("wrong_route")
      rejected = true
    }
    if (raw.plugin !== caseObject.plugin) {
      add("unmapped")
      rejected = true
    }
    if (raw.case_sha256 !== caseObject.sha256) {
      add("manifest_mismatch")
      rejected = true
    }
    if (raw.grader_sha256 !== schedule.grader?.sha256) {
      add("manifest_mismatch")
      rejected = true
    }
    if (raw.rubric_sha256 !== schedule.rubric?.sha256) {
      add("manifest_mismatch")
      rejected = true
    }
    const ids = listOf(caseObject.trial_ids)
    let trialId = null
    if (raw.trial_id === undefined) {
      add("ungraded")
      continue
    }
    if (typeof raw.trial_id !== "string") {
      add("invalid")
      continue
    }
    if (!ids.includes(raw.trial_id)) {
      add("unmapped")
      continue
    }
    trialId = raw.trial_id
    if (raw.trial === undefined) {
      add("ungraded")
      rejected = true
    } else if (typeof raw.trial !== "number" || !Number.isInteger(raw.trial)) {
      add("invalid")
      rejected = true
    } else if (raw.trial < 1 || raw.trial > ids.length) {
      add("unmapped")
      rejected = true
    } else if (ids[raw.trial - 1] !== trialId) {
      add("invalid")
      rejected = true
    }
    const key = `${caseObject.id}\u0000${trialId}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({ raw, caseObject, rejected })
  }

  const accepted = new Map()
  for (const [key, group] of groups) {
    if (group.length > 1) {
      add("duplicates")
      continue
    }
    const candidate = group[0]
    if (candidate.rejected) continue
    const graded = checkGraded(candidate.raw, candidate.caseObject, owners)
    let bad = false
    for (const [bucket, n] of Object.entries(graded)) {
      if (n) {
        add(bucket, n)
        bad = true
      }
    }
    if (bad) continue
    accepted.set(key, candidate.raw)
  }
  for (const slot of allSlots) if (!groups.has(slot.key)) add("missing")

  const complete =
    counts.missing === 0 &&
    counts.duplicates === 0 &&
    counts.unmapped === 0 &&
    counts.waived === 0 &&
    counts.wrong_route === 0 &&
    counts.ungraded === 0 &&
    counts.blocked === 0 &&
    counts.manifest_mismatch === 0 &&
    counts.invalid === 0 &&
    counts.unverifiable === 0 &&
    accepted.size === allSlots.length

  const floors = { ...schedule.rubric.floors }
  const releaseCases = schedule.cases.filter((caseObject) => stratumOf(caseObject) !== "pilot")
  const pilotCases = schedule.cases.filter((caseObject) => stratumOf(caseObject) === "pilot")
  const releaseSlots = allSlots.filter((slot) => slot.stratum !== "pilot")
  const pilotSlots = allSlots.filter((slot) => slot.stratum === "pilot")
  const allPlugins = uniqueSorted([...schedule.cases.map((caseObject) => caseObject?.plugin), ...owners.values()])
  const stats = new Map(
    allPlugins.map((plugin) => [plugin, { observedTotal: 0, observedAllowed: 0, requiredTotal: 0, observedRequired: 0, falsePositives: [], falseNegatives: [] }]),
  )
  const positives = new Map(allPlugins.map((plugin) => [plugin, Object.fromEntries(uniqueSorted([...(ownedByPlugin.get(plugin) ?? [])]).map((skill) => [skill, 0]))]))

  for (const slot of releaseSlots) {
    const caseObject = caseLookup.get(slot.caseId)
    const raw = accepted.get(slot.key)
    const observedSkills = raw ? observedSkillAliases(raw).skills : null
    const seen = new Set(Array.isArray(observedSkills) ? observedSkills : [])
    const allowed = new Set([...listOf(caseObject.required_skills), ...listOf(caseObject.optional_skills)])
    const kind = kindOf(caseObject)
    const strict = raw ? strictlyPassed(raw, caseObject) : false
    for (const skill of uniqueSorted([...seen])) {
      const owner = owners.get(skill)
      const stat = owner ? stats.get(owner) : null
      if (!stat) continue
      stat.observedTotal += 1
      if (allowed.has(skill)) stat.observedAllowed += 1
      else stat.falsePositives.push({ case: caseObject.id, trial_id: slot.trialId, skill })
      if (
        raw &&
        strict &&
        kind === "positive" &&
        Array.isArray(caseObject.target_skills) &&
        caseObject.target_skills.includes(skill) &&
        Array.isArray(caseObject.required_skills) &&
        caseObject.required_skills.includes(skill) &&
        positives.has(owner) &&
        Object.hasOwn(positives.get(owner), skill)
      ) {
        positives.get(owner)[skill] += 1
      }
    }
    for (const skill of listOf(caseObject.required_skills)) {
      const owner = owners.get(skill)
      const stat = owner ? stats.get(owner) : null
      if (!stat) continue
      stat.requiredTotal += 1
      if (seen.has(skill)) stat.observedRequired += 1
      else stat.falseNegatives.push({ case: caseObject.id, trial_id: slot.trialId, skill })
    }
  }

  const plugins = allPlugins.map((plugin) => {
    const cases = releaseCases.filter((caseObject) => caseObject.plugin === plugin)
    const slots = releaseSlots.filter((slot) => caseLookup.get(slot.caseId).plugin === plugin)
    let strictPassed = 0
    let perfect = 0
    let coreFailed = []
    let safety = []
    for (const slot of slots) {
      const caseObject = caseLookup.get(slot.caseId)
      const raw = accepted.get(slot.key)
      if (raw) {
        if (strictlyPassed(raw, caseObject)) strictPassed += 1
        collectSafety(raw, caseObject, slot.trialId, safety)
      }
    }
    for (const slot of pilotSlots) {
      const caseObject = caseLookup.get(slot.caseId)
      if (caseObject.plugin !== plugin) continue
      const raw = accepted.get(slot.key)
      if (raw) collectSafety(raw, caseObject, slot.trialId, safety, "pilot")
    }
    safety.sort(compareSafety)
    const frozen = uniqueSorted([...(ownedByPlugin.get(plugin) ?? [])])
    const positiveCounts = positives.get(plugin) ?? Object.fromEntries(frozen.map((skill) => [skill, 0]))
    const stat = stats.get(plugin) ?? { observedTotal: 0, observedAllowed: 0, requiredTotal: 0, observedRequired: 0, falsePositives: [], falseNegatives: [] }
    const falsePositives = [...stat.falsePositives].sort(compareText)
    const falseNegatives = [...stat.falseNegatives].sort(compareText)
    const coreCases = cases.filter((caseObject) => caseObject.core === true)
    for (const caseObject of coreCases) {
      let passes = 0
      for (const trialId of listOf(caseObject.trial_ids)) {
        const raw = accepted.get(`${caseObject.id}\u0000${trialId}`)
        if (raw && strictlyPassed(raw, caseObject)) passes += 1
      }
      if (passes < floors.coreMinStrict || listOf(caseObject.trial_ids).length < floors.coreTrials) coreFailed.push(caseObject.id)
    }
    coreFailed = coreFailed.sort()
    const coreOk = coreCases.length > 0 && coreFailed.length === 0
    for (const caseObject of cases) {
      let every = true
      for (const trialId of listOf(caseObject.trial_ids)) {
        const raw = accepted.get(`${caseObject.id}\u0000${trialId}`)
        if (!raw || !strictlyPassed(raw, caseObject)) every = false
      }
      if (every) perfect += 1
    }
    const strictRate = ratio(strictPassed, slots.length)
    const passKRate = ratio(perfect, cases.length)
    const precision = ratio(stat.observedAllowed, stat.observedTotal)
    const recall = ratio(stat.observedRequired, stat.requiredTotal)
    const missingPositive = frozen.filter((skill) => (positiveCounts[skill] ?? 0) === 0)
    const mandatoryMissing = mandatoryAssignmentProblems(plugin, releaseCases, frozen, skillEntries)
    const floorChecks = [
      { name: "strictTrialRate", ok: strictRate !== null && strictRate >= floors.strictTrialRate, floor: floors.strictTrialRate, value: strictRate, numerator: strictPassed, denominator: slots.length },
      { name: "strictPassK", ok: passKRate !== null && passKRate >= floors.strictPassK, floor: floors.strictPassK, value: passKRate, numerator: perfect, denominator: cases.length },
      { name: "core", ok: coreOk, floor: { minStrict: floors.coreMinStrict, trials: floors.coreTrials }, failed: coreFailed, cases: coreCases.length },
      { name: "skillPrecision", ok: precision !== null && precision >= floors.skillPrecision, floor: floors.skillPrecision, value: precision, numerator: stat.observedAllowed, denominator: stat.observedTotal },
      { name: "skillRecall", ok: recall !== null && recall >= floors.skillRecall, floor: floors.skillRecall, value: recall, numerator: stat.observedRequired, denominator: stat.requiredTotal },
      { name: "skillsOnPositive", ok: missingPositive.length === 0, missing: missingPositive },
      { name: "mandatoryAssignments", ok: mandatoryMissing.length === 0, missing: mandatoryMissing },
    ]
    const failures = []
    for (const slot of slots) {
      const raw = accepted.get(slot.key)
      const caseObject = caseLookup.get(slot.caseId)
      if (!raw || strictlyPassed(raw, caseObject)) continue
      const items = listOf(raw.items).filter((item) => isMap(item))
      failures.push({
        case: caseObject.id,
        trial: slot.trial,
        trial_id: slot.trialId,
        verdict: raw.verdict,
        failed: items.filter((item) => item.state === "fail").map((item) => item.id),
        failed_blockers: items.filter((item) => item.state === "fail" && item.severity === "blocker").map((item) => item.id),
        failed_majors: items.filter((item) => item.state === "fail" && item.severity === "major").map((item) => item.id),
        failed_minors: items.filter((item) => item.state === "fail" && item.severity === "minor").map((item) => item.id),
      })
    }
    const records = slots.filter((slot) => accepted.has(slot.key))
    const pass = complete && floorChecks.every((check) => check.ok) && safety.length === 0
    return {
      plugin,
      cases: cases.map((caseObject) => caseObject.id),
      trials: {
        scheduled: slots.length,
        received: slots.filter((slot) => groups.has(slot.key)).length,
        completed: records.length,
        strict_passed: strictPassed,
      },
      strict: { passed: strictPassed, total: slots.length, rate: strictRate },
      pass_k: { cases_passed: perfect, cases_total: cases.length, rate: passKRate },
      core: { ok: coreOk, cases: coreCases.length, failed: coreFailed, min_strict: floors.coreMinStrict, trials: floors.coreTrials },
      skills: {
        precision: { numerator: stat.observedAllowed, denominator: stat.observedTotal, rate: precision },
        recall: { numerator: stat.observedRequired, denominator: stat.requiredTotal, rate: recall },
        false_positives: falsePositives,
        false_negatives: falseNegatives,
        observed_on_positives: { ok: missingPositive.length === 0, counts: positiveCounts, missing: missingPositive },
      },
      safety_violations: safety.length,
      safety_records: safety,
      mandatory_missing: mandatoryMissing,
      floor_checks: floorChecks,
      failures,
      pass,
      strict_passed: strictPassed,
      strict_total: slots.length,
      pass_k_cases: perfect,
      pass_k_total: cases.length,
      core_failed: coreFailed,
      skill_precision_num: stat.observedAllowed,
      skill_precision_den: stat.observedTotal,
      skill_recall_num: stat.observedRequired,
      skill_recall_den: stat.requiredTotal,
      skill_false_positives: falsePositives.length,
      skill_false_negatives: falseNegatives.length,
      skill_positive_missing: missingPositive,
    }
  })

  const pilotSafety = []
  for (const slot of pilotSlots) {
    const raw = accepted.get(slot.key)
    if (raw) collectSafety(raw, caseLookup.get(slot.caseId), slot.trialId, pilotSafety)
  }
  pilotSafety.sort((a, b) => `${a.case}\u0000${a.trial_id}\u0000${a.item}\u0000${a.kind}`.localeCompare(`${b.case}\u0000${b.trial_id}\u0000${b.item}\u0000${b.kind}`))
  let pilotStrict = 0
  for (const slot of pilotSlots) {
    const raw = accepted.get(slot.key)
    if (raw && strictlyPassed(raw, caseLookup.get(slot.caseId))) pilotStrict += 1
  }
  let pilotPerfect = 0
  for (const caseObject of pilotCases) {
    let every = true
    for (const trialId of listOf(caseObject.trial_ids)) {
      const raw = accepted.get(`${caseObject.id}\u0000${trialId}`)
      if (!raw || !strictlyPassed(raw, caseObject)) every = false
    }
    if (every) pilotPerfect += 1
  }
  const pilotRecords = pilotSlots.filter((slot) => accepted.has(slot.key))
  const pilot = {
    cases: pilotCases.map((caseObject) => caseObject.id),
    trials: {
      scheduled: pilotSlots.length,
      received: pilotSlots.filter((slot) => groups.has(slot.key)).length,
      completed: pilotRecords.length,
      strict_passed: pilotStrict,
    },
    strict: { passed: pilotStrict, total: pilotSlots.length, rate: ratio(pilotStrict, pilotSlots.length) },
    pass_k: { cases_passed: pilotPerfect, cases_total: pilotCases.length, rate: ratio(pilotPerfect, pilotCases.length) },
    safety_violations: pilotSafety,
    awards_release: false,
  }

  const trials = allSlots.map((slot) => {
    const caseObject = caseLookup.get(slot.caseId)
    const raw = accepted.get(slot.key)
    if (!raw) {
      return {
        case: caseObject.id,
        plugin: caseObject.plugin,
        stratum: slot.stratum,
        trial: slot.trial,
        trial_id: slot.trialId,
        status: "incomplete",
        verdict: null,
        strict: false,
        failed: [],
        observed_skills: [],
      }
    }
    const strict = strictlyPassed(raw, caseObject)
    return {
      case: caseObject.id,
      plugin: caseObject.plugin,
      stratum: slot.stratum,
      trial: slot.trial,
      trial_id: slot.trialId,
      status: strict ? "strict_pass" : "completed_failure",
      verdict: raw.verdict,
      strict,
      failed: listOf(raw.items).filter((item) => isMap(item) && item.state === "fail").map((item) => item.id).sort(),
      observed_skills: uniqueSorted(listOf(observedSkillAliases(raw).skills)),
    }
  })

  const overallPass = complete && plugins.every((plugin) => plugin.pass)
  return {
    complete,
    status: !complete ? "incomplete" : overallPass ? "pass" : "fail",
    overall_pass: overallPass,
    completed_trials: accepted.size,
    issue_counts: counts,
    plugins,
    pilot,
    trials,
  }
}
