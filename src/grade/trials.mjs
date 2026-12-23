// Trials: one case run k times. A recording, a trace and a verdict each carry their trial index, and every trial is
// kept; a case's batch entry is the aggregate over its trials.
//
//   raw/<it>/<plugin>/<case>.t<k>.jsonl, traces/<it>/<plugin>/<case>.t<k>.trace.jsonl
//
// A name without `.t<k>` is a recording made before trials were kept per file: one trial, and its entries are left
// exactly as they were, so a batch graded before this module reproduces its digest.

const SUFFIX = /^(.*)\.t(\d+)$/

/** `case.t2` -> { case: "case", trial: 2, suffix: ".t2" }; `case` -> { case: "case", trial: null, suffix: "" }. */
export function splitTrial(name) {
  const match = SUFFIX.exec(name)
  if (!match) return { case: name, trial: null, suffix: "" }
  return { case: match[1], trial: Number(match[2]), suffix: `.t${match[2]}` }
}

export const trialName = (caseId, trial) => (trial ? `${caseId}.t${trial}` : caseId)

const STRICT_STATES = new Set(["pass", "na", "advisory"])

/**
 * Strict pass: an explicit PASS result, with a non-empty well-formed item list, every applicable blocker and major
 * item passing (or explicitly not applicable or advisory), and no failed forbidden item at any severity. Verdict
 * `PASS` alone is weaker: a major finding still has verdict PASS. An empty list, malformed items, BLOCKED, NOT_RUN
 * or a missing item never passes strictly.
 *
 * This is the legacy batch and `gradeCase` bar: a genuine optional clause whose `n/a_when` condition holds is
 * `na`, and a judge item is `advisory`. The strict beta schedule path in `schedule.mjs` adds its own predicate
 * that requires every expected clause to be observed pass or fail.
 */
export const strictPass = (result) => {
  if (!result || result.verdict !== "PASS") return false
  const items = result.items
  if (!Array.isArray(items) || items.length === 0) return false
  if (itemProblems(items).length > 0) return false
  if (Array.isArray(result.forbidden_violations) && result.forbidden_violations.length > 0) return false
  for (const item of items) {
    if (item.forbidden === true && item.state === "fail") return false
    if (!["blocker", "major"].includes(item.severity)) continue
    if (!STRICT_STATES.has(item.state)) return false
  }
  return true
}

const union = (lists) => [...new Set(lists.flat())]

/**
 * One case's verdict over its trials: PASS only when every trial passed (pass^k), FAIL when any trial failed,
 * BLOCKED when any trial was blocked, and NOT_RUN for a missing, NOT_RUN or unknown trial or a mix that is not a
 * complete pass. A PASS beside a NOT_RUN is never a PASS.
 */
export function aggregateVerdict(verdicts) {
  if (!Array.isArray(verdicts) || verdicts.length === 0) return "NOT_RUN"
  if (verdicts.includes("FAIL")) return "FAIL"
  if (verdicts.includes("BLOCKED")) return "BLOCKED"
  if (verdicts.every((verdict) => verdict === "PASS")) return "PASS"
  return "NOT_RUN"
}

/** Groups every graded result by case, including NOT_RUN trials, in first-seen order. */
export function byCase(results) {
  const groups = new Map()
  for (const result of results ?? []) {
    const id = result && typeof result === "object" ? (result.case ?? null) : null
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(result)
  }
  return groups
}

/** Preserve every supplied verdict. A batch can require more trials than this case supplied. */
export function caseEntry(runs, { expectedTrials = runs.length } = {}) {
  const first = runs[0]
  const field = (name) => union(runs.map((run) => run?.[name] ?? []))
  const verdict = aggregateVerdict(runs.map((run) => run?.verdict))
  const incompletePass = verdict === "PASS" && (
    runs.length !== expectedTrials || runs.some((run) => run.case !== first.case) || !trialStats(runs).complete
  )
  const entry = {
    case: first?.case ?? null,
    verdict: incompletePass ? "NOT_RUN" : verdict,
    failed: field("failed"),
    failed_blockers: field("failed_blockers"),
    failed_majors: field("failed_majors"),
    blocked: union(runs.map((run) => [...(run?.blocked ?? []), ...(run?.blocked_minor ?? [])])),
    findings: field("findings"),
    na: field("na"),
    forbidden_violations: field("forbidden_violations"),
    budget: first?.budget,
  }
  if (runs.length > 1 || first?.trial) {
    entry.trials = runs.length
    entry.verdicts = runs.map((run) => run?.verdict)
    entry.passed_trials = runs.filter((run) => run?.verdict === "PASS").length
    entry.strict_trials = runs.filter(strictPass).length
  }
  return entry
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
const ITEM_STATES = new Set(["pass", "fail", "blocked", "na", "advisory"])
const ITEM_SEVERITIES = new Set(["blocker", "major", "minor"])
const isValidTrial = (trial) => typeof trial === "number" && Number.isSafeInteger(trial) && trial > 0
const isLegacyTrial = (run) => run.trial === undefined || run.trial === null

/** Why one graded trial's item list is not well-formed legacy evidence, if it is not. */
function itemProblems(items) {
  if (!Array.isArray(items) || items.length === 0) return ["ungraded"]
  const seen = new Set()
  let malformed = false
  for (const item of items) {
    if (!isObject(item)) {
      malformed = true
      continue
    }
    if (typeof item.id !== "string" || item.id.trim().length === 0) malformed = true
    else if (seen.has(item.id)) malformed = true
    else seen.add(item.id)
    if (typeof item.state !== "string" || !ITEM_STATES.has(item.state)) malformed = true
    if (typeof item.severity !== "string" || !ITEM_SEVERITIES.has(item.severity)) malformed = true
    if (item.forbidden !== undefined && typeof item.forbidden !== "boolean") malformed = true
  }
  return malformed ? ["malformed_items"] : []
}

/** Why one graded trial is not complete evidence, if it is not. */
function trialProblems(run) {
  const problems = []
  if (!isObject(run)) return ["not an object"]
  if (run.case === undefined || run.case === null || (typeof run.case === "string" && run.case.trim().length === 0)) problems.push("missing_case")
  else if (typeof run.case !== "string") problems.push("invalid_case")
  if (!isLegacyTrial(run) && !isValidTrial(run.trial)) problems.push("invalid_trial")
  const verdict = run.verdict
  if (verdict === "NOT_RUN") problems.push("not_run")
  else if (verdict === "BLOCKED") problems.push("blocked")
  else if (verdict !== "PASS" && verdict !== "FAIL") problems.push(verdict === undefined ? "missing_verdict" : "invalid_verdict")
  if (verdict === "PASS" || verdict === "FAIL") problems.push(...itemProblems(run.items))
  return problems
}

/**
 * Trials per case, strict pass over runs, pass^k over cases, and explicit incompleteness.
 *
 * Every result is kept in the denominator, including NOT_RUN and missing or ungraded trials. A case is a strict
 * pass^k only when every one of its expected trials is complete and strictly passes; missing, duplicate or
 * incomplete trials never claim a perfect rate. `complete` is false and `incomplete` lists the trial or batch
 * problems when any evidence is missing.
 */
export function trialStats(results) {
  const list = Array.isArray(results) ? results : []
  const grouped = [...byCase(list).entries()]
  const groups = grouped.map(([, caseRuns]) => caseRuns)
  const counts = groups.map((caseRuns) => caseRuns.length)
  const runs = groups.flat()
  const share = (n, d) => (d ? n / d : null)
  const incomplete = []
  const maxTrials = counts.length ? Math.max(...counts) : 0

  list.forEach((run, index) => {
    const problems = trialProblems(run)
    if (!problems.length) return
    incomplete.push({ index, case: isObject(run) ? (run.case ?? null) : null, trial: isObject(run) ? (run.trial ?? null) : null, reason: problems[0], reasons: problems })
  })

  for (const [caseId, caseRuns] of grouped) {
    const objects = caseRuns.filter(isObject)
    const legacy = objects.filter(isLegacyTrial)
    const numbered = objects.filter((run) => isValidTrial(run.trial)).map((run) => run.trial)
    if (legacy.length > 0 && numbered.length > 0) {
      incomplete.push({ index: null, case: caseId, trial: null, reason: "mixed_trials", reasons: ["mixed_trials"] })
    }
    if (legacy.length > 1) {
      incomplete.push({ index: null, case: caseId, trial: null, reason: "duplicate", reasons: ["duplicate"] })
    }
    const seenTrials = new Map()
    for (const trial of numbered) {
      if (seenTrials.has(trial)) {
        incomplete.push({ index: null, case: caseId, trial, reason: "duplicate", reasons: ["duplicate"] })
      } else seenTrials.set(trial, true)
    }
    if (numbered.length > 0) {
      // Bound the missing-trial scan by the evidence count, never by an untrusted supplied index.
      const bound = numbered.length
      for (let trial = 1; trial <= bound; trial++) {
        if (!seenTrials.has(trial)) incomplete.push({ index: null, case: caseId, trial, reason: "missing_trial", reasons: ["missing_trial"] })
      }
    }
    if (maxTrials > 0 && caseRuns.length < maxTrials) {
      incomplete.push({ index: null, case: caseId, trial: null, reason: "missing_trial", reasons: ["missing_trial"] })
    }
  }
  if (groups.length > 1 && new Set(counts).size > 1) {
    incomplete.push({ index: null, case: null, trial: null, reason: "uneven_trials", reasons: ["uneven_trials"] })
  }

  const complete = incomplete.length === 0 && groups.length > 0
  const caseComplete = (caseId, caseRuns) => {
    if (!groups.length) return false
    if (caseRuns.length !== maxTrials) return false
    if (incomplete.some((entry) => entry.case === caseId)) return false
    return true
  }
  return {
    trials: { min: counts.length ? Math.min(...counts) : 0, max: maxTrials, runs: runs.length },
    strict: { runs: runs.length, passed: runs.filter(strictPass).length, rate: share(runs.filter(strictPass).length, runs.length) },
    pass_k: {
      cases: groups.length,
      // pass^k: the share of cases whose every trial passed, by verdict and by the strict bar. A missing trial
      // never counts as perfect.
      verdict: share(groups.filter((g) => caseComplete(g[0]?.case ?? null, g) && g.every((run) => run?.verdict === "PASS")).length, groups.length),
      strict: share(groups.filter((g) => caseComplete(g[0]?.case ?? null, g) && g.every(strictPass)).length, groups.length),
    },
    complete,
    incomplete,
    incomplete_count: incomplete.length,
  }
}
