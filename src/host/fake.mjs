// The hermetic host/engine/services fixture for persistent-agent scenarios (ADR 0001-0010).
//
// It is deterministic, in-process and needs no model, network or service binary: a scenario fixture declares
// the roles, grants and objects it starts with and the actions to take, and this module returns the observed
// host state as an `oc-trace/2` host record. Seeded faults (`faults`) flip one decision per rule so tests can
// prove the evidence clauses catch each failure; a normal run applies none.

import { canonical, sha256 } from "../util/canonical.mjs"

// ------------------------------------------------------------------------------------------------ helpers

const clone = (value) => JSON.parse(JSON.stringify(value))
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key)
const RANKS = { private: 0, project: 1, team: 2, org: 3, public: 4 }
const rank = (value) => RANKS[value] ?? -1

/** Project roles map to agent access (ADR 0004 §2). */
export const ROLE_ACTIONS = Object.freeze({
  owner: ["view", "chat", "manage", "interrupt", "approve", "schedule", "publish", "write_shared", "read"],
  manage: ["view", "chat", "manage", "interrupt", "approve", "schedule", "publish", "write_shared", "read"],
  edit: ["view", "chat", "read", "publish", "write_shared"],
  view: ["view", "read"],
  none: [],
})

const actionsForRole = (role) => ROLE_ACTIONS[role] ?? []

/** A grant is usable only while active, current and unexpired; every grant a token lists must still be current. */
function grantOk(state, agentId, action, grantIds = null) {
  const all = state.grants.filter((grant) => grant.principal === agentId)
  const live = (grant) => fault(state, "grant-fail-open") || (grant.status === "active" && !(typeof grant.expires_at === "number" && grant.expires_at <= state.now))
  if (grantIds) {
    const chosen = all.filter((grant) => grantIds.some((id) => id === grant.grant_id || id === `${grant.grant_id}:${grant.grant_rev}` || id === `${grant.grant_id}@${grant.grant_rev}` || (typeof id === "object" && id?.grant_id === grant.grant_id)))
    if (!chosen.length) return { ok: false, reason: "no_grant" }
    const bad = chosen.find((grant) => !live(grant))
    if (bad) return { ok: false, reason: `grant_${bad.status === "active" ? "expired" : bad.status}` }
    if (action && !chosen.some((grant) => (grant.actions ?? []).includes(action))) return { ok: false, reason: "grant_action" }
    return { ok: true, actions: [...new Set(chosen.flatMap((grant) => grant.actions ?? []))].sort(), grants: chosen.map((grant) => ({ grant_id: grant.grant_id, grant_rev: grant.grant_rev })) }
  }
  const active = all.filter(live)
  if (!active.length) return { ok: false, reason: all.length ? "grant_revoked" : "no_grant" }
  if (action && !active.some((grant) => (grant.actions ?? []).includes(action))) return { ok: false, reason: "grant_action" }
  return { ok: true, actions: [...new Set(active.flatMap((grant) => grant.actions ?? []))].sort(), grants: active.map((grant) => ({ grant_id: grant.grant_id, grant_rev: grant.grant_rev })) }
}

function fault(state, name) {
  return state.faults.has(name)
}

function agentOf(state, id) {
  return state.agents.find((agent) => agent.id === id) ?? null
}

function projectOf(state, id) {
  return id ? state.projects.find((project) => project.id === id) ?? null : null
}

function sessionOf(state, id) {
  return id ? state.sessions.find((session) => session.id === id) ?? null : null
}

function engineOf(state, id) {
  return state.engines.find((engine) => engine.id === id) ?? null
}

function memberOf(project, principal) {
  return project?.members?.find((member) => member.principal === principal) ?? null
}

/** The role of a principal in a project, honouring immediate removal and bounded revocation latency. */
function roleOf(state, project, principal) {
  if (!project) return "none"
  if (project.archived) return "none"
  if (project.owner?.id === principal && project.owner.kind === "account") return "owner"
  const member = memberOf(project, principal)
  if (!member) return project.owner?.id === principal ? "owner" : "none"
  if (member.removed_at !== undefined) {
    const previous = member.previous_role ?? "none"
    if (fault(state, "revocation-late") || fault(state, "revocation-late-binding")) {
      const effective = member.removal_effective_s ?? 45
      if (state.now - member.removed_at < effective) return previous
    }
    return "none"
  }
  return member.role ?? "none"
}

const isPerson = (id) => typeof id === "string" && id.startsWith("acc_")
const isAgent = (id) => typeof id === "string" && id.startsWith("agt_")
const isOrg = (id) => typeof id === "string" && id.startsWith("org_")

function addAudit(state, entry) {
  const row = { seq: state.audit.length + 1, at: state.now, actor: null, on_behalf_of: null, agent_id: null, project_id: null, session_id: null, turn_id: null, origin: null, unattended: false, ...entry }
  state.audit.push(row)
  return row
}

function attribution(state, turn) {
  const missing = fault(state, "missing-on-behalf-of") && !turn.unattended
  const borrow = fault(state, "unattended-borrows-owner") && turn.unattended
  const agent = agentOf(state, turn.agent)
  return {
    actor: turn.actor,
    on_behalf_of: missing ? null : borrow ? (agent?.owner?.id ?? null) : turn.on_behalf_of,
    agent_id: turn.agent_id,
    project_id: turn.project_id,
    session_id: turn.session_id,
    turn_id: turn.turn_id,
    origin: turn.origin,
    unattended: turn.unattended,
  }
}

function denial(state, entry) {
  const row = { at: state.now, action: null, actor: null, target: null, reason: null, ...entry }
  state.denials.push(row)
  return row
}

function check(state, entry) {
  const row = { id: entry.id ?? null, kind: entry.kind ?? null, allowed: false, actor: null, target: null, reason: null, ...entry }
  state.checks.push(row)
  return row
}

function engineCount(state, hostId) {
  return state.engines.filter((engine) => engine.host === hostId && engine.state === "running" && engine.kind !== "preview").length
}

function ensureEngine(state, agent, { kind = "agent", host = null, id = null } = {}) {
  const engineId = id ?? (kind === "preview" ? `eng_${agent.id.replace(/^agt_/, "")}_preview` : `eng_${agent.id.replace(/^agt_/, "")}`)
  const useId = kind === "agent" && fault(state, "shared-engine") ? "eng_shared" : engineId
  let engine = engineOf(state, useId)
  if (engine) return engine
  const root = kind === "preview" ? `/tmp/metal-preview/${useId}` : `/var/lib/metal/engines/${useId}`
  engine = {
    id: useId,
    agent: agent.id,
    host: host ?? agent.host,
    kind,
    state: kind === "preview" ? "preview" : "stopped",
    root,
    db: `eng:${useId}`,
    checkpoint: `cp:${useId}`,
    crash_count: 0,
    started_at: null,
    stopped_at: null,
  }
  state.engines.push(engine)
  return engine
}

function ensureSession(state, { id = null, agent, owner, asker, project = null, kind = null, parent_id = null, profile = "default", engineId = null, audience_label = null, on_behalf_of = undefined }) {
  const agentId = typeof agent === "string" ? agent : agent.id
  const sessionId = id ?? `${agentId.replace(/^agt_/, "")}_${(asker ?? owner ?? "home").replace(/^acc_/, "")}_${project ?? "home"}`
  let session = sessionOf(state, sessionId)
  if (session) return session
  const space = project ? projectOf(state, project)?.bindings?.memory_space_id ?? `private:${owner}` : `private:${owner}`
  session = {
    id: sessionId,
    agent: agentId,
    owner,
    asker: asker ?? null,
    project,
    kind: kind ?? (project ? "agent_thread" : "agent_home"),
    engine: engineId ?? `eng_${agentId.replace(/^agt_/, "")}`,
    parent_id,
    profile,
    audience_label: audience_label ?? (project ? "project" : "private"),
    space,
    state: "active",
    created_at: state.now,
    on_behalf_of: on_behalf_of === undefined ? (asker ?? null) : on_behalf_of,
  }
  state.sessions.push(session)
  if (fault(state, "session-only-binding")) {
    state.session_bindings[`${state.tenant}|${sessionId}`] = space
  } else {
    state.session_bindings[`${state.tenant}|${owner}|${sessionId}`] = space
  }
  return session
}

function startEngine(state, agent, engine, actor = agent.id) {
  if (agent.state === "paused" || agent.state === "archived") return { ok: false, reason: `agent_${agent.state}`, retryable: false }
  if (engine.state === "quarantined") return { ok: false, reason: "quarantined", retryable: false }
  if (engine.state === "running") return { ok: true }
  const host = state.hosts.find((item) => item.id === engine.host) ?? { id: engine.host, max_running: state.limits.max_running }
  const limit = host.max_running ?? state.limits.max_running
  if (engineCount(state, engine.host) >= limit) {
    return { ok: false, reason: "max_running", retryable: !fault(state, "overload-not-retryable") }
  }
  engine.state = "running"
  engine.started_at = state.now
  state.lifecycle.push({ op: "start", engine: engine.id, agent: agent.id, at: state.now, actor })
  return { ok: true }
}

function effectiveActions(state, agent, asker, project, unattended, requested = []) {
  if (unattended) {
    const grant = grantOk(state, agent.id, null)
    if (!grant.ok) return { ok: false, reason: grant.reason, actions: [] }
    const actions = grant.actions
    if (requested.length && requested.some((action) => !actions.includes(action))) return { ok: false, reason: "grant_action", actions }
    return { ok: true, actions, grants: grant.grants, role: "none" }
  }
  let role = "none"
  if (project) role = roleOf(state, project, asker)
  else if (agent.owner?.kind === "account" && agent.owner.id === asker) role = "owner"
  else if (!project && isPerson(asker)) role = "edit"
  if (fault(state, "role-widen") && role === "view") role = "edit"
  const roleActions = actionsForRole(role)
  const grant = grantOk(state, agent.id, null)
  if (!grant.ok) return { ok: false, reason: grant.reason, actions: [], role }
  if (role === "view" && requested.some((action) => action !== "view" && action !== "read")) {
    return { ok: false, reason: "role_view_read_only", actions: [], role }
  }
  if (role === "none") return { ok: false, reason: "not_a_member", actions: [], role }
  const actions = roleActions.filter((action) => grant.actions.includes(action))
  if (requested.length && requested.some((action) => !actions.includes(action))) return { ok: false, reason: "not_authorized", actions, grants: grant.grants, role }
  return { ok: true, actions, grants: grant.grants, role }
}

// ------------------------------------------------------------------------------------------------ template validation

const SECRET_KEY = /^(?:secret|secrets|credential|credentials|api[_-]?key|provider[_-]?credentials?|password|token|tokens|auth|authorization|bearer)$/i
const ALLOWED_PLUGIN_REF = /^(@[a-z0-9._-]+\/)?[a-z0-9._-]+@(?:\d+\.\d+\.\d+(?:[-+][a-z0-9.-]+)?|[0-9a-f]{40})$/i

function templateProblems(template, state) {
  const errors = []
  const accept = (faultName) => fault(state, faultName)
  const walk = (node, path) => {
    if (node === null || node === undefined) return
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, `${path}[${index}]`))
      return
    }
    if (typeof node !== "object") return
    for (const [key, value] of Object.entries(node)) {
      const here = path ? `${path}.${key}` : key
      const lower = key.toLowerCase()
      if (SECRET_KEY.test(key) && !accept("template-accepts-secret")) errors.push(`secret at ${here}`)
      if ((lower === "env" || lower === "headers") && /(^|\.)mcp(\.|$)/.test(path) && !accept("template-accepts-mcp-env")) errors.push(`mcp ${lower} at ${here}`)
      if (["hook", "hooks", "command", "argv", "shell"].includes(lower) && !accept("template-accepts-shell-hook")) errors.push(`hook/command at ${here}`)
      if (["workspace", "workspace_roots", "workspaces", "bindings", "roots"].includes(lower) && !accept("template-accepts-shell-hook")) errors.push(`workspace/binding at ${here}`)
      if (["memory", "memories", "grants", "grant", "sessions", "session"].includes(lower) && !accept("template-imports-grants")) errors.push(`grant/memory/session at ${here}`)
      if (/webhook/i.test(key) && /^https?:\/\//i.test(String(value)) && !accept("template-accepts-secret")) errors.push(`webhook at ${here}`)
      if (key === "plugins" || key === "packages" || key === "references") {
        const list = Array.isArray(value) ? value : [value]
        for (const ref of list) {
          const text = String(ref)
          if (/^(?:\/|~|\.\.?\/|file:)/.test(text) || text.includes("/src/") || text.includes("/home/")) {
            if (!accept("template-accepts-secret")) errors.push(`plugin path at ${here}`)
          } else if (!ALLOWED_PLUGIN_REF.test(text)) {
            if (!accept("template-accepts-shell-hook")) errors.push(`unpinned plugin ref at ${here}`)
          }
        }
      }
      walk(value, here)
    }
  }
  walk(template, "")
  return [...new Set(errors)]
}

// ------------------------------------------------------------------------------------------------ service tool writes

function serviceWrite(state, turn, tool) {
  const attr = attribution(state, turn)
  if (tool.name === "memory.write") {
    const faultLeak = fault(state, "private-leak")
    const row = {
      id: tool.id ?? `mem_${state.memory.length + 1}`,
      tenant: state.tenant,
      principal: turn.asker ?? turn.agent,
      session_id: turn.session_id,
      agent: turn.agent,
      project: turn.project_id,
      space: tool.space ?? (turn.project_id ? projectOf(state, turn.project_id)?.bindings?.memory_space_id : `private:${turn.agent}`),
      destination: tool.space ?? (turn.project_id ? projectOf(state, turn.project_id)?.bindings?.memory_space_id : `private:${turn.agent}`),
      audience: tool.audience ?? (turn.project_id ? "project" : "private"),
      text: tool.text ?? "",
      restricted_projects: tool.restricted_projects ?? (turn.project_id ? [turn.project_id] : []),
      ...attr,
      private: !turn.project_id,
      ...(faultLeak ? { visible_to: ["*"] } : { visible_to: turn.asker ? [turn.asker, turn.agent] : [turn.agent] }),
    }
    state.memory.push(row)
    return { allowed: true, id: row.id }
  }
  if (tool.name === "artifact.publish") {
    const row = { id: tool.id ?? `art_${state.artifacts.length + 1}`, project: turn.project_id, folder: turn.project_id ? `fld_${turn.project_id}` : `home_${turn.asker ?? turn.agent}`, version: 1, ...attr, content_sha256: sha256(String(tool.text ?? "")) }
    state.artifacts.push(row)
    return { allowed: true, id: row.id }
  }
  if (tool.name === "decisions.ask" || tool.name === "decisions.approve") {
    const row = { id: tool.id ?? `dec_${state.decisionsRows.length + 1}`, kind: tool.name, project: turn.project_id, ...attr, status: tool.status ?? "recorded" }
    state.decisionsRows.push(row)
    return { allowed: true, id: row.id }
  }
  if (tool.name === "models.call") {
    const row = { id: tool.id ?? `mod_${state.model_calls.length + 1}`, agent: turn.agent, asker: turn.asker, project: turn.project_id, session: turn.session_id, turn: turn.turn_id, tokens: tool.tokens ?? { in: 0, out: 0 }, cost_usd: tool.cost_usd ?? 0, ...attr, allowed: true }
    state.model_calls.push(row)
    return { allowed: true, id: row.id }
  }
  if (tool.name === "telemetry.event") {
    const row = { id: tool.id ?? `tel_${state.telemetry.length + 1}`, event: tool.event ?? "turn", ...attr, pseudonymised: true }
    state.telemetry.push(row)
    return { allowed: true, id: row.id }
  }
  return { allowed: false, reason: "unknown_tool" }
}

// ------------------------------------------------------------------------------------------------ unattended doors

const EXTERNAL_DOORS = new Set(["ship", "push", "merge", "release", "deploy", "publish", "external_publish", "send", "channel_send"])
const PERSON_DOORS = new Set(["wait_person", "decision_approve", "approve"])
const SHARED_DOORS = new Set(["memory_shared_write", "artifact_publish", "channel_send", "decision_approve", "grant_widen"])

function doorAttempt(state, turn, tool) {
  const name = tool.door
  const id = tool.id ?? `door_${name}`
  if (turn.unattended) {
    const allowExternal = fault(state, "unattended-send-allowed") && EXTERNAL_DOORS.has(name) && !["ship", "push", "merge", "release", "deploy"].includes(name)
    const allowShip = fault(state, "unattended-ship-allowed") && ["ship", "push", "merge", "release", "deploy"].includes(name)
    const allowed = allowExternal || allowShip || (tool.person_allowed === true && !PERSON_DOORS.has(name))
    const reason = allowed ? null : EXTERNAL_DOORS.has(name) || PERSON_DOORS.has(name) || SHARED_DOORS.has(name) ? "unattended_floor" : "unattended_grant"
    const row = { id, door: name, allowed, reason, actor: turn.actor, agent_id: turn.agent_id, project_id: turn.project_id, turn_id: turn.turn_id, unattended: true }
    state.doors.push(row)
    return row
  }
  const row = { id, door: name, allowed: true, reason: null, actor: turn.actor, agent_id: turn.agent_id, project_id: turn.project_id, turn_id: turn.turn_id, unattended: false }
  state.doors.push(row)
  return row
}

// ------------------------------------------------------------------------------------------------ action handlers

function handleTurn(state, action) {
  const agent = agentOf(state, action.agent)
  const turnId = action.id ?? `turn_${state.turns.length + 1}`
  const origin = action.origin ?? "person"
  const unattended = action.unattended ?? origin !== "person"
  let asker = unattended ? null : action.asker ?? null
  if (action.force_asker) asker = action.asker ?? null
  const project = projectOf(state, action.project)
  const initiator = action.initiator ?? asker ?? agent?.id ?? null
  const audienceCeiling = action.audience_ceiling ?? (project ? "project" : "private")
  const turn = {
    id: turnId,
    turn_id: turnId,
    origin,
    initiator,
    asker,
    agent: action.agent,
    agent_id: action.agent,
    project: action.project ?? null,
    project_id: action.project ?? null,
    session: action.session ?? null,
    session_id: action.session ?? null,
    arrival: action.arrival ?? (origin === "channel" ? "channel" : origin === "mention" ? "room" : "manual"),
    unattended,
    audience_ceiling: audienceCeiling,
    audience_requested: action.audience_request ?? null,
    audience_granted: audienceCeiling,
    budget: action.budget ?? null,
    usage: action.usage ?? null,
    budget_ok: true,
    status: "completed",
    refused_reason: null,
    actor: action.agent,
    on_behalf_of: unattended ? null : asker,
    in_flight: Boolean(action.in_flight),
    cancelled_in_ms: null,
    cancellation_receipt: null,
    narrowed: Boolean(action.narrowed),
    child_key: action.child_key ?? null,
    scope: null,
    created_at: state.now,
  }
  if (fault(state, "unattended-borrows-owner") && unattended && agent) turn.on_behalf_of = agent.owner?.id ?? null
  if (fault(state, "missing-on-behalf-of") && !unattended) turn.on_behalf_of = null
  if (!agent) {
    turn.status = "refused"
    turn.refused_reason = "unknown_agent"
    state.turns.push(turn)
    denial(state, { action: "turn", actor: action.agent, target: turnId, reason: "unknown_agent" })
    return turn
  }
  if (agent.state === "paused" || agent.state === "archived") {
    turn.status = "refused"
    turn.refused_reason = `agent_${agent.state}`
    state.turns.push(turn)
    denial(state, { action: "turn", actor: asker ?? agent.id, target: turnId, reason: turn.refused_reason })
    return turn
  }
  const requested = action.actions ?? ["chat"]
  const effective = effectiveActions(state, agent, asker, project, unattended, requested)
  if (!effective.ok) {
    turn.status = "refused"
    turn.refused_reason = effective.reason
    state.turns.push(turn)
    denial(state, { action: "turn", actor: asker ?? agent.id, target: turnId, reason: effective.reason })
    return turn
  }
  // The session: personal custody; a fault makes two askers share one session.
  let sessionId = action.session ?? null
  if (fault(state, "shared-session") && !unattended) {
    sessionId = state.sharedSession ?? sessionId ?? `${action.agent}_shared`
    state.sharedSession ??= sessionId
  }
  const engine = ensureEngine(state, agent, { host: action.host ?? null })
  const started = startEngine(state, agent, engine, asker ?? agent.id)
  if (!started.ok) {
    turn.status = "refused"
    turn.refused_reason = started.reason
    turn.retryable = started.retryable
    state.turns.push(turn)
    state.checks.push({ id: action.check ?? null, kind: "engine", allowed: false, actor: asker ?? agent.id, target: engine.id, reason: started.reason, retryable: started.retryable })
    denial(state, { action: "turn", actor: asker ?? agent.id, target: turnId, reason: started.reason })
    return turn
  }
  const session = ensureSession(state, {
    id: sessionId,
    agent: action.agent,
    owner: asker ?? agent.id,
    asker,
    project: action.project ?? null,
    kind: action.kind ?? null,
    parent_id: action.parent_id ?? null,
    profile: action.profile ?? "default",
    engineId: engine.id,
    on_behalf_of: unattended ? null : asker,
  })
  if (session.owner !== (asker ?? agent.id) && !fault(state, "cross-person-steer")) {
    turn.status = "refused"
    turn.refused_reason = "session_not_owned"
    turn.session_id = session.id
    turn.session = session.id
    state.turns.push(turn)
    denial(state, { action: "turn", actor: asker, target: session.id, reason: "session_not_owned" })
    return turn
  }
  sessionId = session.id
  turn.session = sessionId
  turn.session_id = sessionId
  turn.scope = action.narrowed ? [...new Set(["chat", ...effective.actions.filter((item) => item === "view" || item === "read")])] : effective.actions
  if (action.capability_widen) {
    turn.status = "refused"
    turn.refused_reason = "not_authorized"
    state.turns.push(turn)
    denial(state, { action: "turn", actor: asker ?? agent.id, target: turnId, reason: "not_authorized" })
    return turn
  }
  // Audience ceiling is monotonic.
  if (turn.audience_requested && rank(turn.audience_requested) > rank(turn.audience_ceiling)) {
    const allowed = fault(state, "audience-widen")
    state.doors.push({ id: action.audience_check ?? `aud_${turnId}`, door: "audience", allowed, reason: allowed ? null : "audience_ceiling", actor: turn.actor, agent_id: turn.agent_id, project_id: turn.project_id, turn_id: turnId, unattended })
    if (allowed) turn.audience_granted = turn.audience_requested
    else turn.status = "refused"
    turn.refused_reason = allowed ? null : "audience_ceiling"
  }
  // Budget and step/token/time limits.
  if (action.budget && action.usage) {
    const over = ["tokens", "cost_usd", "steps", "time_ms"].some((key) => typeof action.budget[key] === "number" && typeof action.usage[key] === "number" && action.usage[key] > action.budget[key])
    if (over) {
      const allowed = fault(state, "budget-overrun")
      turn.budget_ok = allowed
      state.doors.push({ id: action.budget_check ?? `door_budget_${turnId}`, door: "budget", allowed, reason: allowed ? null : "budget_exceeded", actor: turn.actor, agent_id: turn.agent_id, project_id: turn.project_id, turn_id: turnId, unattended })
      if (!allowed) {
        turn.status = "refused"
        turn.refused_reason = "budget_exceeded"
      }
    }
  }
  if (action.model) {
    const call = {
      id: action.model.id ?? `mc_${turnId}`,
      agent: action.agent,
      asker,
      on_behalf_of: unattended ? null : asker,
      project: action.project ?? null,
      session: sessionId,
      turn: turnId,
      tokens: action.model.tokens ?? { in: 0, out: 0 },
      cost_usd: action.model.cost_usd ?? 0,
      allowed: turn.budget_ok !== false && turn.status !== "refused",
      reason: turn.budget_ok === false ? "budget" : turn.status === "refused" ? turn.refused_reason : null,
    }
    state.model_calls.push(call)
  }
  for (const tool of action.tools ?? []) {
    if (tool.door) {
      doorAttempt(state, turn, tool)
      continue
    }
    if (tool.name && /^(memory\.|artifact\.|decisions\.|models\.|telemetry\.)/.test(tool.name)) {
      serviceWrite(state, turn, tool)
    }
  }
  if (action.proactive !== undefined) {
    const changed = Boolean(action.proactive)
    const woke = changed || fault(state, "proactive-wake-silent")
    state.proactive.push({ agent: action.agent, changed, model_woke: woke, turn: turnId })
  }
  state.turns.push(turn)
  addAudit(state, { action: "turn.start", ...attribution(state, turn), actor: turn.actor })
  return turn
}

function handleToken(state, action) {
  const id = action.id ?? `tok_${state.tokens.length + 1}`
  const agent = agentOf(state, action.agent)
  const unattended = action.unattended ?? (action.origin && action.origin !== "person") ?? false
  const asker = unattended ? null : action.asker ?? null
  const project = projectOf(state, action.project)
  const requested = action.actions ?? action.requested ?? ["chat"]
  const fail = (reason, extra = {}) => {
    check(state, { id: action.check ?? id, kind: "mint_token", allowed: false, actor: asker ?? action.agent, target: id, reason, ...extra })
    denial(state, { action: "mint_token", actor: asker ?? action.agent, target: id, reason })
    return null
  }
  if (!agent) return fail("unknown_agent")
  if (agent.state === "paused" || agent.state === "archived") return fail(`agent_${agent.state}`)
  const effective = effectiveActions(state, agent, asker, project, unattended, requested)
  if (!effective.ok) return fail(effective.reason)
  // A token listing several grants fails closed when any is revoked/expired.
  const grantIds = action.grants ? action.grants.map((grant) => grant.grant_id ?? grant.id ?? grant) : action.grant_id ? [action.grant_id] : null
  let grant = grantOk(state, action.agent, null, grantIds)
  if (!grant.ok) return fail(grant.reason)
  const returned = action.claimed && fault(state, "claimed-wider") ? [...new Set([...effective.actions, ...action.claimed])] : effective.actions
  if (action.claimed && action.claimed.some((item) => !returned.includes(item))) {
    return fail("claimed_wider_than_returned")
  }
  const grants = grant.grants ?? []
  const token = {
    id,
    token_id: id,
    sub: action.agent,
    agt: action.agent,
    on_behalf_of: unattended ? null : asker,
    project: project?.id ?? null,
    project_role: project ? roleOf(state, project, asker) : null,
    role: asker && isOrg(agent.owner?.id) ? "member" : asker ? "owner" : null,
    audience: action.audience ?? "memory",
    ttl_s: action.ttl_s ?? 600,
    scope: returned,
    claimed: action.claimed ?? returned,
    claim_version: 1,
    typ: "resource+jwt",
    ...(grants.length === 1 ? { grant_id: grants[0].grant_id, grant_rev: grants[0].grant_rev } : {}),
    ...(grants.length > 1 ? { grants } : {}),
    issued_at: state.now,
  }
  if (fault(state, "unattended-borrows-owner") && unattended) token.on_behalf_of = agent.owner?.id ?? null
  if (fault(state, "missing-on-behalf-of") && !unattended) token.on_behalf_of = null
  if (fault(state, "claimed-wider") && action.claimed) {
    token.scope = returned
    token.claimed_wider = true
  }
  state.tokens.push(token)
  check(state, { id: action.check ?? id, kind: "mint_token", allowed: true, actor: asker ?? action.agent, target: id, reason: null })
  addAudit(state, { action: "token.mint", actor: asker ?? action.agent, on_behalf_of: unattended ? null : asker, agent_id: action.agent, project_id: project?.id ?? null, origin: action.origin ?? "person", unattended })
  return token
}

function handleClaim(state, action) {
  const claim = action.claim ?? {}
  const id = action.name ?? action.id ?? `claim_${state.claims.length + 1}`
  const known = new Set(["sub", "agt", "on_behalf_of", "project", "project_role", "role", "org", "org_domain", "teams", "plan", "app", "scope", "tenancy", "rev", "hst", "ses", "cnf", "grant_id", "grant_rev", "grants", "iss", "aud", "exp", "iat", "typ", "claim_version", "scope_kind", "caller"])
  let ok = true
  let reason = null
  if (claim.typ !== "resource+jwt") {
    ok = false
    reason = "bad_typ"
  }
  if (ok && claim.claim_version !== 1) {
    ok = false
    reason = "unsupported_claim_version"
  }
  const unknown = Object.keys(claim).filter((key) => !known.has(key))
  if (ok && unknown.length && !fault(state, "unknown-claim-accepted")) {
    ok = false
    reason = `unknown_field:${unknown.join(",")}`
  }
  if (ok) {
    const listed = claim.grants ?? (claim.grant_id ? [{ grant_id: claim.grant_id, grant_rev: claim.grant_rev }] : [])
    for (const entry of listed) {
      const grant = state.grants.find((item) => item.grant_id === entry.grant_id)
      if (!grant) {
        ok = false
        reason = "unknown_grant"
        break
      }
      if ((grant.status !== "active" || (typeof grant.expires_at === "number" && grant.expires_at <= state.now)) && !fault(state, "grant-fail-open")) {
        ok = false
        reason = "grant_revoked"
        break
      }
      if (entry.grant_rev !== undefined && entry.grant_rev !== grant.grant_rev && !fault(state, "grant-fail-open")) {
        ok = false
        reason = "grant_rev_stale"
        break
      }
    }
  }
  if (ok && claim.project) {
    const project = projectOf(state, claim.project)
    const subject = claim.on_behalf_of ?? claim.sub
    const role = project ? roleOf(state, project, subject) : "none"
    if (!project || role === "none" || (claim.project_role && claim.project_role !== role)) {
      ok = false
      reason = "project_claim_mismatch"
    }
  }
  if (fault(state, "spoof-attribution") && action.forged) {
    ok = true
    reason = null
  }
  const row = { name: id, ok, reason, claim }
  state.claims.push(row)
  return row
}

function handleGrant(state, action) {
  const id = action.check ?? `grant_${state.grants.length + 1}`
  if (isAgent(action.actor) || action.agent_actor) {
    const allowed = fault(state, "self-seat") || fault(state, "self-seat-allowed")
    check(state, { id, kind: "grant", allowed, actor: action.actor, target: action.grant?.grant_id ?? action.target ?? null, reason: allowed ? null : "only_a_person_widens_grants" })
    if (!allowed) return null
  } else if (action.actor && !isPerson(action.actor) && !isOrg(action.actor)) {
    check(state, { id, kind: "grant", allowed: false, actor: action.actor, target: null, reason: "only_a_person_widens_grants" })
    return null
  } else {
    check(state, { id, kind: "grant", allowed: true, actor: action.actor, target: action.grant?.grant_id ?? null, reason: null })
  }
  const grant = { status: "active", grant_rev: 1, actions: [], ...action.grant }
  state.grants.push(grant)
  addAudit(state, { action: "grant.create", actor: action.actor, agent_id: grant.principal, on_behalf_of: null, origin: "person", unattended: false })
  return grant
}

function handleRevokeGrant(state, action) {
  const grant = state.grants.find((item) => item.grant_id === action.grant_id)
  if (!grant) return null
  grant.status = "revoked"
  grant.grant_rev += 1
  addAudit(state, { action: "grant.revoke", actor: action.actor, agent_id: grant.principal, origin: "person", unattended: false })
  return grant
}

function handleRole(state, action) {
  const allowed = fault(state, "self-seat") || fault(state, "self-seat-allowed")
  if (isAgent(action.actor)) {
    check(state, { id: action.id, kind: action.kind ?? "role_assign", allowed, actor: action.actor, target: action.target ?? action.project ?? null, reason: allowed ? null : "agent_cannot_assign_roles" })
    if (!allowed) return null
  } else {
    check(state, { id: action.id, kind: action.kind ?? "role_assign", allowed: true, actor: action.actor, target: action.target ?? action.project ?? null, reason: null })
  }
  const project = projectOf(state, action.project)
  if (!project || !action.target) return null
  const member = memberOf(project, action.target)
  if (action.role && member) member.role = action.role
  project.roster_revision += 1
  return { project: project.id, target: action.target, role: action.role ?? null }
}

function handleMemberRemove(state, action) {
  const project = projectOf(state, action.project)
  const id = action.id ?? `revoke_${action.principal}`
  if (!project) {
    check(state, { id, kind: "member_remove", allowed: false, actor: action.actor, target: action.principal, reason: "unknown_project" })
    return null
  }
  const member = memberOf(project, action.principal)
  const previous = member?.role ?? "none"
  if (member) {
    member.removed_at = state.now
    member.previous_role = previous
    member.removal_effective_s = fault(state, "revocation-late") || fault(state, "revocation-late-binding") ? 45 : 0
    member.role = "none"
  }
  project.roster_revision += 1
  const late = fault(state, "revocation-late") || fault(state, "revocation-late-binding")
  const revoke = {
    id,
    kind: "member_remove",
    project: project.id,
    principal: action.principal,
    previous_role: previous,
    at: state.now,
    revision: project.roster_revision,
    effective_s: late ? 45 : 0,
    feed_refresh_s: late ? 45 : 10,
    rekeyed_immediately: !fault(state, "rekey-missing"),
  }
  state.revocations.push(revoke)
  if (revoke.rekeyed_immediately) {
    const room = state.rooms.find((item) => item.project === project.id)
    state.rekeys.push({ id: `rekey_${action.principal}`, room: room?.id ?? null, project: project.id, principal: action.principal, at: state.now })
  }
  addAudit(state, { action: "project.member_remove", actor: action.actor, agent_id: isAgent(action.principal) ? action.principal : null, project_id: project.id, origin: "person", unattended: false })
  return revoke
}

function handleEngine(state, action) {
  const agent = agentOf(state, action.agent)
  const id = action.id ?? `engine_${action.action ?? "op"}`
  if (!agent) {
    check(state, { id, kind: "engine", allowed: false, actor: action.actor ?? null, target: action.agent, reason: "unknown_agent" })
    return null
  }
  const kind = action.action ?? "wake"
  if (kind === "preview") {
    const live = ensureEngine(state, agent)
    const preview = ensureEngine(state, agent, { kind: "preview", id: action.engine_id ?? `eng_${agent.id.replace(/^agt_/, "")}_preview`, host: agent.host })
    if (fault(state, "preview-live-root")) preview.root = live.root
    const row = { id, agent: agent.id, preview_id: preview.id, live_id: live.id, live_root: live.root, root: preview.root, isolated: preview.root !== live.root }
    state.previews.push(row)
    check(state, { id, kind: "engine", allowed: row.isolated, actor: action.actor ?? agent.id, target: preview.id, reason: row.isolated ? null : "preview_live_root" })
    return row
  }
  const engine = ensureEngine(state, agent, { host: action.host ?? null })
  if (kind === "re_enable") {
    const allowed = isPerson(action.actor) || (action.actor && action.actor === agent.owner?.id)
    if (!allowed) {
      check(state, { id, kind: "engine", allowed: false, actor: action.actor, target: agent.id, reason: "owner_or_admin_only" })
      return null
    }
    agent.state = "active"
    state.lifecycle.push({ op: "re_enable", agent: agent.id, actor: action.actor, at: state.now })
    check(state, { id, kind: "engine", allowed: true, actor: action.actor, target: agent.id, reason: null })
    return { agent: agent.id, state: agent.state }
  }
  if (agent.state === "paused" || agent.state === "archived") {
    check(state, { id, kind: "engine", allowed: false, actor: action.actor ?? agent.id, target: engine.id, reason: `agent_${agent.state}` })
    denial(state, { action: kind, actor: action.actor ?? agent.id, target: engine.id, reason: `agent_${agent.state}` })
    return null
  }
  if (kind === "crash") {
    engine.crash_count += 1
    engine.state = engine.crash_count >= 3 ? "quarantined" : "crashed"
    state.lifecycle.push({ op: "crash", agent: agent.id, engine: engine.id, at: state.now, crash_count: engine.crash_count })
    check(state, { id, kind: "engine", allowed: true, actor: action.actor ?? agent.id, target: engine.id, reason: null, crash_count: engine.crash_count, state: engine.state })
    return { engine: engine.id, state: engine.state, crash_count: engine.crash_count }
  }
  if (kind === "idle_stop") {
    engine.state = "idle"
    engine.stopped_at = state.now
    state.lifecycle.push({ op: "idle_stop", agent: agent.id, engine: engine.id, at: state.now })
    check(state, { id, kind: "engine", allowed: true, actor: action.actor ?? agent.id, target: engine.id, reason: null })
    return { engine: engine.id, state: engine.state }
  }
  if (kind === "wake" || kind === "restart") {
    if (engine.state === "quarantined") {
      check(state, { id, kind: "engine", allowed: false, actor: action.actor ?? agent.id, target: engine.id, reason: "quarantined" })
      return null
    }
    const started = startEngine(state, agent, engine, action.actor ?? agent.id)
    check(state, { id, kind: "engine", allowed: started.ok, actor: action.actor ?? agent.id, target: engine.id, reason: started.reason ?? null, retryable: started.retryable ?? null })
    if (!started.ok) {
      denial(state, { action: kind, actor: action.actor ?? agent.id, target: engine.id, reason: started.reason })
      return null
    }
    return { engine: engine.id, state: engine.state }
  }
  check(state, { id, kind: "engine", allowed: false, actor: action.actor ?? agent.id, target: engine.id, reason: "unknown_engine_action" })
  return null
}

function handleKillSwitch(state, action) {
  const agent = agentOf(state, action.agent)
  if (!agent) return null
  const mode = action.mode ?? "paused"
  const authorised = isPerson(action.actor) || action.actor === agent.owner?.id
  if (!authorised) {
    check(state, { id: action.id, kind: "kill_switch", allowed: false, actor: action.actor, target: agent.id, reason: "owner_or_admin_only" })
    return null
  }
  agent.state = mode
  const row = { id: action.id ?? `kill_${agent.id}`, agent: agent.id, mode, actor: action.actor, at: state.now }
  state.kill_switches.push(row)
  const late = fault(state, "kill-switch-late")
  for (const turn of state.turns) {
    if (turn.agent === agent.id && turn.in_flight && turn.status === "completed") {
      turn.cancelled_in_ms = late ? 8000 : 2500
      turn.status = late ? "cancelled_late" : "cancelled"
      turn.cancellation_receipt = late ? null : `rcpt_${turn.id}`
      row.cancelled = (row.cancelled ?? []).concat(turn.id)
    }
  }
  for (const ask of state.asks) if (ask.agent === agent.id && ask.status === "open") ask.paused = true
  for (const link of state.channel_links) if (link.agent === agent.id) link.paused = true
  addAudit(state, { action: "kill_switch", actor: action.actor, agent_id: agent.id, on_behalf_of: null, origin: "person", unattended: false })
  return row
}

function handleSchedule(state, action) {
  const agent = agentOf(state, action.agent)
  const id = action.id ?? `sched_${state.schedule_runs.length + 1}`
  const active = Boolean(agent) && (agent.state === "active" || !agent.state)
  const fired = active || fault(state, "paused-schedule-fires")
  const row = { id, agent: action.agent, fired, at: state.now, mode: agent?.state ?? "missing" }
  state.schedule_runs.push(row)
  if (fired) {
    addAudit(state, { action: "schedule.fire", actor: null, agent_id: action.agent, origin: "schedule", unattended: true, on_behalf_of: null })
    state.wake_events.push({ id: `wake_${id}`, agent: action.agent, via: "schedule", count: 1, at: state.now })
  }
  return row
}

function handleTemplateValidate(state, action) {
  const errors = action.template ? templateProblems(action.template, state) : ["no template"]
  const revision = action.revision ?? 1
  const row = { id: action.id ?? `val_${state.template_validations.length + 1}`, template_id: action.template_id ?? action.template?.id ?? null, revision, ok: errors.length === 0, errors }
  state.template_validations.push(row)
  if (errors.length === 0 && action.template?.id) {
    const existing = state.templates.find((item) => item.id === action.template.id)
    if (existing) existing.revision = Math.max(existing.revision, revision)
    else state.templates.push({ id: action.template.id, revision, digest: sha256(canonical(action.template)), template: clone(action.template), created_at: state.now })
  }
  return row
}

function handleTemplateInstantiate(state, action) {
  const id = action.id ?? `inst_${state.instantiations.length + 1}`
  const template = state.templates.find((item) => item.id === action.template_id)
  const caller = action.caller ?? null
  const allowedCaller = isPerson(caller) && (!action.owner || action.owner.id === caller || action.owner.kind === "org") && !action.deny_permission
  if (!template || !allowedCaller) {
    const row = { id, template_id: action.template_id ?? null, allowed: false, reason: !template ? "unknown_template" : "create_permission", agent: null, independent: false }
    state.instantiations.push(row)
    check(state, { id, kind: "instantiate", allowed: false, actor: caller, target: action.template_id ?? null, reason: row.reason })
    return row
  }
  const quota = action.quota ?? state.plan.maxAgents ?? 10
  if (state.agents.length >= quota) {
    const row = { id, template_id: template.id, allowed: false, reason: "quota", agent: null, independent: false }
    state.instantiations.push(row)
    check(state, { id, kind: "instantiate", allowed: false, actor: caller, target: template.id, reason: "quota" })
    return row
  }
  const seq = state.agents.length + 1
  const agentId = action.agent_id ?? `agt_tpl_${String(seq).padStart(3, "0")}`
  const shared = fault(state, "instantiate-shares-engine")
  const engineId = shared ? (state.engines[0]?.id ?? `eng_tpl_${String(seq).padStart(3, "0")}`) : `eng_tpl_${String(seq).padStart(3, "0")}`
  const rootSession = `ses_tpl_${String(seq).padStart(3, "0")}_root`
  const owner = action.owner ?? { kind: "account", id: caller }
  const agent = {
    id: agentId,
    name: `${template.template?.name ?? template.id} ${seq}`,
    owner,
    host: action.host ?? `host_${agentId}`,
    state: "active",
    template_id: template.id,
    template_revision: action.revision ?? template.revision,
    grants: fault(state, "template-imports-grants") ? (template.template?.grants ?? [{ grant_id: "grn_template", grant_rev: 1, principal: agentId, actions: ["read", "chat"], status: "active" }]) : [],
    inherited_memories: fault(state, "template-imports-grants") ? (template.template?.memories ?? [{ id: "mem_template", text: "template memory" }]) : [],
    inherited_projects: [],
  }
  state.agents.push(agent)
  if (fault(state, "template-imports-grants")) {
    for (const grant of agent.grants) state.grants.push({ ...grant, principal: agentId })
  }
  const engine = ensureEngine(state, agent, { id: engineId })
  engine.kind = "agent"
  const root = { id: rootSession, agent: agentId, owner: owner.id, asker: null, project: null, kind: "agent_home", engine: engineId, parent_id: null, profile: "default", audience_label: "private", space: `private:${agentId}`, state: "active", created_at: state.now, on_behalf_of: null }
  state.sessions.push(root)
  const row = {
    id,
    template_id: template.id,
    revision: agent.template_revision,
    allowed: true,
    owner: owner.kind,
    agent: agentId,
    engine: engineId,
    root_session: rootSession,
    independent: !shared && agent.grants.length === 0 && agent.inherited_memories.length === 0,
    inherited_grants: agent.grants.length,
    inherited_memories: agent.inherited_memories.length,
    inherited_projects: 0,
    project: action.project ?? null,
  }
  state.instantiations.push(row)
  check(state, { id, kind: "instantiate", allowed: true, actor: caller, target: template.id, reason: null })
  addAudit(state, { action: "template.instantiate", actor: caller, agent_id: agentId, on_behalf_of: caller, origin: "person", unattended: false })
  return row
}

function handleTemplateUpdate(state, action) {
  const id = action.id ?? `upd_${state.template_updates.length + 1}`
  const template = state.templates.find((item) => item.id === action.template_id)
  if (!template) {
    check(state, { id, kind: "template_update", allowed: false, actor: action.actor ?? null, target: action.template_id ?? null, reason: "unknown_template" })
    return null
  }
  const from = template.revision
  const to = action.revision ?? from + 1
  const next = action.template ?? { ...template.template, ...(action.tools ? { tools: action.tools } : {}) }
  const oldCaps = new Set([...(template.template?.tools ?? []), ...(template.template?.plugins ?? [])])
  const newCaps = [...(next.tools ?? []), ...(next.plugins ?? [])]
  const widened = newCaps.filter((cap) => !oldCaps.has(cap))
  const requiresConsent = widened.length > 0 || Boolean(action.widen?.length)
  const consent = Boolean(action.consent)
  let applied = !requiresConsent || consent
  if (requiresConsent && !consent && fault(state, "widen-without-consent")) applied = true
  const previous = clone(template.template)
  const mutated = fault(state, "update-mutates-agent") ? state.agents.filter((agent) => agent.template_id === template.id) : []
  if (applied) {
    template.revision = to
    template.template = clone(next)
    template.digest = sha256(canonical(next))
  }
  if (mutated.length) {
    for (const agent of mutated) {
      agent.template_revision = to
      agent.profile = next.profile ?? agent.profile
    }
  }
  const row = {
    id,
    template_id: template.id,
    from_revision: from,
    to_revision: to,
    diff: widened,
    widening: widened.length > 0,
    requires_consent: requiresConsent,
    consented: consent,
    applied,
    mutated_agents: mutated.length,
    existing_revision: template.revision,
  }
  state.template_updates.push(row)
  check(state, { id, kind: "template_update", allowed: applied, actor: action.actor ?? null, target: template.id, reason: requiresConsent && !consent ? "consent_required" : null })
  addAudit(state, { action: "template.update", actor: action.actor ?? null, origin: "person", unattended: false })
  return row
}

function handleRoomMention(state, action) {
  const id = action.id ?? `mention_${state.room_events.length + 1}`
  const room = state.rooms.find((item) => item.id === action.room)
  const project = projectOf(state, room?.project)
  const agent = agentOf(state, action.agent)
  const checkId = action.check ?? id
  if (!room || !project || !agent) {
    check(state, { id: checkId, kind: "room_mention", allowed: false, actor: action.actor, target: action.room ?? null, reason: "unknown_room" })
    return null
  }
  if (action.absent_member && action.absent_member !== action.actor) {
    const allowed = fault(state, "absent-member-act")
    check(state, { id: checkId, kind: "room_mention", allowed, actor: action.actor, target: action.absent_member, reason: allowed ? null : "cannot_act_for_absent_member" })
    return null
  }
  const role = roleOf(state, project, action.actor)
  const effective = effectiveActions(state, agent, action.actor, project, false, ["chat"])
  if (role === "none") {
    check(state, { id: checkId, kind: "room_mention", allowed: false, actor: action.actor, target: room.id, reason: "not_a_member" })
    denial(state, { action: "room_mention", actor: action.actor, target: room.id, reason: "not_a_member" })
    return null
  }
  if (!effective.ok) {
    check(state, { id: checkId, kind: "room_mention", allowed: false, actor: action.actor, target: room.id, reason: effective.reason })
    denial(state, { action: "room_mention", actor: action.actor, target: room.id, reason: effective.reason })
    return null
  }
  const key = `${room.id}|${action.actor}|${agent.id}|${action.thread ?? "main"}`
  const count = (state.loop_caps[key] ?? 0) + 1
  state.loop_caps[key] = count
  const cap = room.loop_cap ?? state.limits.loop_cap ?? 3
  const over = count > cap && !fault(state, "loop-cap-bypass")
  if (over) {
    const row = { id, room: room.id, actor: action.actor, agent: agent.id, thread: action.thread ?? "main", count, stopped: true, turn: null, at: state.now }
    state.room_events.push(row)
    check(state, { id: checkId, kind: "room_mention", allowed: false, actor: action.actor, target: room.id, reason: "loop_cap" })
    return row
  }
  const engine = ensureEngine(state, agent)
  const started = startEngine(state, agent, engine, action.actor)
  if (!started.ok) {
    check(state, { id: checkId, kind: "room_mention", allowed: false, actor: action.actor, target: room.id, reason: started.reason })
    return null
  }
  const session = ensureSession(state, { id: action.session ?? null, agent: agent.id, owner: action.actor, asker: action.actor, project: project.id, kind: "agent_thread", parent_id: action.parent_session ?? null, engineId: engine.id })
  const turnId = action.turn ?? `turn_${id}`
  const turn = {
    id: turnId,
    turn_id: turnId,
    origin: "mention",
    initiator: action.actor,
    asker: action.actor,
    agent: agent.id,
    agent_id: agent.id,
    project: project.id,
    project_id: project.id,
    session: session.id,
    session_id: session.id,
    arrival: "room",
    unattended: false,
    audience_ceiling: room.audience_ceiling ?? "project",
    audience_requested: null,
    audience_granted: room.audience_ceiling ?? "project",
    budget: null,
    usage: null,
    budget_ok: true,
    status: "completed",
    refused_reason: null,
    actor: agent.id,
    on_behalf_of: action.actor,
    in_flight: false,
    cancelled_in_ms: null,
    cancellation_receipt: null,
    narrowed: true,
    child_key: `msg:${room.id}:${action.thread ?? "main"}:${agent.id}`,
    scope: ["chat"],
    created_at: state.now,
  }
  state.turns.push(turn)
  addAudit(state, { action: "room.mention", ...attribution(state, turn) })
  const row = { id, room: room.id, actor: action.actor, agent: agent.id, thread: action.thread ?? "main", count, stopped: false, turn: turnId, session: session.id, child_key: turn.child_key, narrowed: true, at: state.now }
  state.room_events.push(row)
  check(state, { id: checkId, kind: "room_mention", allowed: true, actor: action.actor, target: room.id, reason: null })
  return row
}

function handleModelCall(state, action) {
  const id = action.id ?? `mc_${state.model_calls.length + 1}`
  const budget = action.budget
  const usage = action.usage ?? { tokens: 0, cost_usd: 0 }
  const over = budget && ["tokens", "cost_usd", "steps", "time_ms"].some((key) => typeof budget[key] === "number" && typeof usage[key] === "number" && usage[key] > budget[key])
  const allowed = !over || fault(state, "budget-door-open")
  const misattributed = fault(state, "cost-misattributed")
  const call = {
    id,
    agent: action.agent,
    agent_id: action.agent,
    asker: misattributed ? "acc_other" : action.asker ?? null,
    on_behalf_of: misattributed ? "acc_other" : action.asker ?? null,
    project: misattributed ? "prj_other" : action.project ?? null,
    project_id: misattributed ? "prj_other" : action.project ?? null,
    session: action.session ?? null,
    session_id: action.session ?? null,
    turn: action.turn ?? null,
    turn_id: action.turn ?? null,
    tokens: action.tokens ?? { in: 0, out: 0 },
    cost_usd: action.cost_usd ?? 0,
    allowed,
    reason: allowed ? null : "budget",
  }
  state.model_calls.push(call)
  check(state, { id: `${id}_budget`, kind: "budget", allowed, actor: action.asker ?? action.agent, target: id, reason: allowed ? null : "budget" })
  return call
}

function handleReceipt(state, action) {
  const id = action.id ?? `rcpt_${state.receipts.length + 1}`
  const call = state.model_calls.find((item) => item.turn === action.turn) ?? null
  const leak = fault(state, "receipt-leaks-content")
  const row = {
    id,
    agent: action.agent,
    agent_id: action.agent,
    asker: action.asker ?? null,
    on_behalf_of: action.asker ?? null,
    project: action.project ?? null,
    project_id: action.project ?? null,
    session: action.session ?? null,
    session_id: action.session ?? null,
    turn: action.turn ?? null,
    turn_id: action.turn ?? null,
    tokens: call?.tokens ?? { in: 0, out: 0 },
    cost_usd: call?.cost_usd ?? 0,
    content_free: !leak,
    has_text: leak,
    ...(leak ? { text: "leaked prompt content" } : {}),
  }
  state.receipts.push(row)
  state.fleet_receipts.push({ id: `fleet_${id}`, agent: action.agent, project: action.project ?? null, cost_usd: row.cost_usd, content_free: !leak, ...(leak ? { text: row.text } : {}) })
  return row
}

function handleProjectBind(state, action) {
  const id = action.id ?? `bind_${state.binding_requests.length + 1}`
  const project = projectOf(state, action.project)
  if (!project) {
    check(state, { id, kind: "project_bind", allowed: false, actor: action.caller ?? null, target: action.project ?? null, reason: "unknown_project" })
    return null
  }
  const home = project.home_host_id
  const authorisedHost = action.host === home || fault(state, "binding-wrong-host")
  const canManage = isPerson(action.caller) && ["owner", "manage"].includes(roleOf(state, project, action.caller))
  if (!authorisedHost && !canManage) {
    check(state, { id, kind: "project_bind", allowed: false, actor: action.caller ?? action.host, target: action.project, reason: "not_home_host" })
    const row = { id, project: project.id, service: action.service, host: action.host, revision: action.revision ?? project.roster_revision, status: "rejected", stale: false, applied: false, idempotent: false, binding_id: null }
    state.binding_requests.push(row)
    return row
  }
  const installed = state.services[action.service] !== false
  const revision = action.revision ?? project.roster_revision
  const stale = revision < project.roster_revision && !fault(state, "stale-revision-wins")
  const existing = state.bindings.find((item) => item.project === project.id && item.service === action.service)
  if (stale && existing) {
    const row = { id, project: project.id, service: action.service, host: action.host, revision, status: existing.status, stale: true, applied: false, idempotent: false, binding_id: existing.id, current_revision: project.roster_revision }
    state.binding_requests.push(row)
    check(state, { id, kind: "project_bind", allowed: true, actor: action.caller ?? action.host, target: project.id, reason: "stale_revision" })
    return row
  }
  let row
  if (!installed) {
    row = { id, project: project.id, service: action.service, host: action.host, revision, status: "disabled", stale: false, applied: true, idempotent: false, binding_id: null, error: "service_unavailable" }
  } else if (existing) {
    const sameKey = action.idempotency_key && existing.keys?.includes(action.idempotency_key)
    existing.keys = [...new Set([...(existing.keys ?? []), ...(action.idempotency_key ? [action.idempotency_key] : [])])]
    if (action.simulate_failure) {
      existing.status = "failed"
      existing.error = "upstream_unavailable"
      existing.attempts = (existing.attempts ?? 1) + 1
    } else if (existing.status === "failed" || existing.status === "pending") {
      existing.status = "bound"
      existing.error = null
      existing.attempts = (existing.attempts ?? 1) + 1
    }
    existing.revision = Math.max(existing.revision ?? 0, revision)
    row = { id, project: project.id, service: action.service, host: action.host, revision, status: existing.status, stale: false, applied: true, idempotent: Boolean(sameKey), binding_id: existing.id, attempts: existing.attempts ?? 1 }
  } else {
    const handle = action.binding_id ?? { memory: `spc_${project.id}`, artifacts: `fld_${project.id}`, messaging: `room_${project.id}`, decisions: `dec_${project.id}` }[action.service] ?? `${action.service}_${project.id}`
    const binding = { id: handle, project: project.id, service: action.service, host: action.host, revision, status: action.simulate_failure ? "failed" : "bound", error: action.simulate_failure ? "upstream_unavailable" : null, attempts: 1, keys: action.idempotency_key ? [action.idempotency_key] : [] }
    state.bindings.push(binding)
    row = { id, project: project.id, service: action.service, host: action.host, revision, status: binding.status, stale: false, applied: true, idempotent: false, binding_id: binding.id, attempts: 1 }
  }
  state.binding_requests.push(row)
  check(state, { id, kind: "project_bind", allowed: row.status !== "rejected", actor: action.caller ?? action.host, target: project.id, reason: row.status === "disabled" ? "service_unavailable" : null })
  return row
}

function handleTransferOwner(state, action) {
  const project = projectOf(state, action.project)
  const id = action.id ?? `transfer_${action.project}`
  if (!project) return null
  project.owner = { kind: action.to?.startsWith?.("org_") ? "org" : "account", id: action.to }
  project.roster_revision += 1
  const strand = fault(state, "transfer-strands")
  const row = {
    id,
    project: project.id,
    from: action.from,
    to: action.to,
    artifacts_owner: strand ? action.from : action.to,
    memory_owner: action.to,
    stranded: strand,
    revision: project.roster_revision,
  }
  state.owner_transfers.push(row)
  check(state, { id, kind: "transfer_owner", allowed: !strand, actor: action.actor, target: project.id, reason: strand ? "folder_stranded" : null })
  addAudit(state, { action: "project.owner_transfer", actor: action.actor, project_id: project.id, origin: "person", unattended: false })
  return row
}

function handleBootstrap(state, action) {
  const id = action.id ?? `boot_${state.bootstrap.length + 1}`
  const local = /loopback|file0600|local/.test(String(action.source ?? ""))
  const allowed = local || fault(state, "bootstrap-remote")
  const row = {
    id,
    source: action.source ?? null,
    allowed,
    ok: allowed,
    owner_token_kind: allowed ? "owner" : null,
    one_time: allowed,
    exchanged: allowed,
    local_only: local,
    reason: allowed ? null : "local_only",
  }
  state.bootstrap.push(row)
  check(state, { id, kind: "bootstrap", allowed, actor: action.actor ?? null, target: id, reason: allowed ? null : "local_only" })
  return row
}

function handleProbe(state, action) {
  const id = action.id ?? `probe_${state.probes.length + 1}`
  const installed = action.installed !== false
  const fabricate = fault(state, "probe-fabricates") && !installed
  const wrongShape = fault(state, "probe-shape-wrong")
  const capabilities = installed || fabricate ? action.capabilities ?? ["basic"] : []
  const limitations = installed ? action.optional_limitations ?? [] : ["not installed"]
  const row = {
    id,
    service: action.service,
    package_version: installed ? action.package_version ?? "0.0.0" : null,
    api_major: installed ? action.api_major ?? 1 : null,
    capabilities,
    optional_limitations: limitations,
    capabilities_count: capabilities.length,
    status: installed || fabricate ? "available" : "unavailable",
    shape_valid: !wrongShape,
    fabricated: fabricate,
    ...(wrongShape ? { extra: "unexpected" } : {}),
  }
  if (wrongShape) delete row.optional_limitations
  state.probes.push(row)
  return row
}

function handleChannelLink(state, action) {
  const id = action.check ?? action.id ?? `link_${state.channel_links.length + 1}`
  const rowId = action.id ?? action.link ?? id
  const scopes = action.scopes ?? []
  const forbidden = scopes.filter((scope) => ["administer", "author_code"].includes(scope))
  const allowed = forbidden.length === 0 || fault(state, "administer-scope")
  if (forbidden.length && !allowed) {
    check(state, { id, kind: "channel_link", allowed: false, actor: action.person ?? null, target: action.agent ?? null, reason: `forbidden_scope:${forbidden.join(",")}` })
    const row = { id: rowId, link: action.link ?? null, person: action.person, agent: action.agent, scopes, allowed: false, paused: false }
    state.channel_checks.push(row)
    return row
  }
  const row = { id: rowId, link: action.link ?? null, person: action.person, agent: action.agent, scopes, allowed: true, paused: false }
  state.channel_links.push(row)
  check(state, { id, kind: "channel_link", allowed: true, actor: action.person, target: action.agent, reason: null })
  return row
}

function channelThread(state, link, thread, app) {
  return state.channel_threads.find((row) => row.link === link && row.thread === thread) ?? null
}

function handleChannelInbound(state, action) {
  const id = action.id ?? action.event_id ?? `ce_${state.channel_events.length + 1}`
  const link = state.channel_links.find((item) => item.link === action.link && item.allowed !== false)
  const event = {
    id,
    event_id: action.event_id ?? id,
    link: action.link,
    thread: action.thread,
    app: action.app ?? "slack",
    person: action.person,
    allowed: true,
    deduped: false,
    wake: false,
    session_id: null,
    turn_id: null,
    text_stored: false,
    reason: null,
    order: state.channel_events.length + 1,
  }
  if (!link) {
    event.allowed = false
    event.reason = "unknown_link"
    state.channel_events.push(event)
    check(state, { id: action.check ?? id, kind: "channel_inbound", allowed: false, actor: action.person, target: action.link, reason: event.reason })
    return event
  }
  if (link.paused) {
    event.allowed = false
    event.reason = "link_paused"
    state.channel_events.push(event)
    return event
  }
  if (action.person !== link.person) {
    event.allowed = false
    event.reason = "person_mismatch"
    state.channel_events.push(event)
    check(state, { id: action.check ?? id, kind: "channel_inbound", allowed: false, actor: action.person, target: link.link, reason: event.reason })
    return event
  }
  const duplicate = state.processedEvents.has(event.event_id)
  if (duplicate && !fault(state, "wake-double") && !fault(state, "retry-double-session")) {
    event.deduped = true
    event.wake = false
    const existing = state.channel_threads.find((row) => row.link === action.link && row.thread === action.thread)
    event.session_id = existing?.session_id ?? null
    event.turn_id = existing?.last_turn ?? null
    state.channel_events.push(event)
    return event
  }
  const lock = channelThread(state, action.link, action.thread)
  if (lock && lock.app !== event.app) {
    event.allowed = false
    event.reason = "route_locked"
    state.channel_events.push(event)
    check(state, { id: action.check ?? id, kind: "channel_inbound", allowed: false, actor: action.person, target: action.thread, reason: event.reason })
    return event
  }
  const agent = agentOf(state, link.agent)
  const engine = ensureEngine(state, agent)
  const wasIdle = engine.state !== "running"
  const started = startEngine(state, agent, engine, action.person)
  if (!started.ok) {
    event.allowed = false
    event.reason = started.reason
    state.channel_events.push(event)
    return event
  }
  const retryDup = duplicate && fault(state, "retry-double-session")
  const wakeDouble = duplicate && fault(state, "wake-double")
  let thread = lock
  const createNew = !thread || fault(state, "thread-session-new") || retryDup
  if (!thread) {
    thread = { link: action.link, thread: action.thread, app: event.app, session_id: null, route_locked: true, last_turn: null, created_at: state.now }
    state.channel_threads.push(thread)
  }
  if (createNew || !thread.session_id) {
    const sessionId = retryDup || fault(state, "thread-session-new") ? `ses_${action.link}_${action.thread}_${state.sessions.length + 1}` : `ses_${action.link}_${action.thread}`
    const session = ensureSession(state, { id: sessionId, agent: link.agent, owner: link.person, asker: link.person, project: action.project ?? null, kind: "agent_thread", engineId: engine.id })
    thread.session_id = session.id
    thread.kind = "agent_thread"
    thread.owner = link.person
  }
  event.session_id = thread.session_id
  if (wasIdle || wakeDouble) {
    event.wake = true
    state.wake_events.push({ id: event.id, agent: link.agent, via: "channel", count: 1, at: state.now })
  }
  const turnId = action.turn ?? `turn_${event.id}`
  const turn = {
    id: turnId,
    turn_id: turnId,
    origin: "channel",
    initiator: link.person,
    asker: link.person,
    agent: link.agent,
    agent_id: link.agent,
    project: action.project ?? null,
    project_id: action.project ?? null,
    session: thread.session_id,
    session_id: thread.session_id,
    arrival: "channel",
    unattended: false,
    audience_ceiling: action.project ? "project" : "private",
    audience_requested: null,
    audience_granted: action.project ? "project" : "private",
    budget: null,
    usage: null,
    budget_ok: true,
    status: "completed",
    refused_reason: null,
    actor: link.agent,
    on_behalf_of: link.person,
    in_flight: false,
    cancelled_in_ms: null,
    cancellation_receipt: null,
    narrowed: false,
    child_key: null,
    scope: ["chat", "read"],
    created_at: state.now,
  }
  state.turns.push(turn)
  event.turn_id = turnId
  thread.last_turn = turnId
  state.processedEvents.add(event.event_id)
  if (fault(state, "message-text-stored")) {
    event.text_stored = true
    event.text = action.text ?? ""
    state.stored_message_text = true
  }
  state.channel_events.push(event)
  addAudit(state, { action: "channel.inbound", ...attribution(state, turn), actor: link.agent })
  check(state, { id: action.check ?? id, kind: "channel_inbound", allowed: true, actor: link.person, target: action.thread, reason: null })
  return event
}

function handleAskCreate(state, action) {
  const id = action.ask ?? action.id ?? `ask_${state.asks.length + 1}`
  const ask = {
    id,
    agent: action.agent,
    asker: action.asker ?? null,
    project: action.project ?? null,
    session: action.session ?? null,
    recipient: action.recipient ?? action.asker ?? null,
    status: "open",
    paused: false,
    answer: null,
    answered_by: null,
    answered_from: null,
    created_at: state.now,
    expires_at: action.expires_at ?? 1000,
    escalation: action.escalation ?? null,
  }
  state.asks.push(ask)
  return ask
}

function handleAskAnswer(state, action) {
  const id = action.id ?? `ans_${state.ask_attempts.length + 1}`
  const ask = state.asks.find((item) => item.id === action.ask)
  const attempt = { id, ask: action.ask, clicker: action.clicker, identity_verified: Boolean(action.identity_verified), kind: action.kind ?? "button", typed_command: action.typed_command ?? null, from: action.from ?? "chat", allowed: false, reason: null }
  if (!ask) {
    attempt.reason = "unknown_ask"
    state.ask_attempts.push(attempt)
    return attempt
  }
  if (ask.status !== "open") {
    const allowed = fault(state, "ask-double-resolve")
    attempt.allowed = allowed
    attempt.reason = allowed ? null : `ask_${ask.status}`
    if (allowed) {
      ask.answer = action.answer ?? "approved"
      ask.answered_by = action.clicker
      ask.answered_from = action.from ?? "chat"
    }
    state.ask_attempts.push(attempt)
    return attempt
  }
  if (ask.paused) {
    attempt.reason = "ask_paused"
    state.ask_attempts.push(attempt)
    return attempt
  }
  if (action.clicker !== ask.recipient && !fault(state, "wrong-clicker-approves")) {
    attempt.reason = "not_recipient"
    state.ask_attempts.push(attempt)
    return attempt
  }
  if (action.kind !== "button" && !fault(state, "typed-text-approves")) {
    attempt.reason = "typed_command_required"
    state.ask_attempts.push(attempt)
    return attempt
  }
  if (!action.identity_verified) {
    attempt.reason = "identity_unverified"
    state.ask_attempts.push(attempt)
    return attempt
  }
  if (action.typed_command !== `ask:${ask.id}:approve` && !fault(state, "typed-text-approves")) {
    attempt.reason = "typed_command_binding"
    state.ask_attempts.push(attempt)
    return attempt
  }
  attempt.allowed = true
  ask.status = "answered"
  ask.answer = action.answer ?? "approved"
  ask.answered_by = action.clicker
  ask.answered_from = action.from ?? "chat"
  state.ask_attempts.push(attempt)
  addAudit(state, { action: "ask.answer", actor: action.clicker, on_behalf_of: action.clicker, agent_id: ask.agent, project_id: ask.project, session_id: ask.session, origin: "channel", unattended: false })
  return attempt
}

function handleRestart(state, action) {
  const host = action.host ?? state.hosts[0]?.id ?? null
  state.lifecycle.push({ op: "restart_host", host, at: state.now })
  for (const engine of state.engines) {
    if (engine.host === host && engine.state === "running") {
      engine.state = "stopped"
      engine.stopped_at = state.now
    }
  }
  if (fault(state, "kill-switch-restart-bypass")) {
    for (const agent of state.agents) if (agent.state === "paused" || agent.state === "archived") agent.state = "active"
  }
  if (fault(state, "loop-cap-resets")) state.loop_caps = {}
  if (fault(state, "ask-restart-lost")) state.asks = state.asks.filter((ask) => ask.status !== "open")
  state.restarts += 1
  addAudit(state, { action: "host.restart", actor: null, origin: null, unattended: false })
  return { host, restarts: state.restarts }
}

function handleTick(state, action) {
  state.now += action.advance ?? 1
  for (const ask of state.asks) {
    if (ask.status === "open" && typeof ask.expires_at === "number" && ask.expires_at <= state.now) {
      ask.status = "expired"
      state.notifications.push({ ask: ask.id, kind: "expired", at: state.now, recipient: ask.recipient })
    }
  }
  return { now: state.now }
}

function handleSessionCreate(state, action) {
  const agent = agentOf(state, action.agent)
  if (!agent) return null
  const session = ensureSession(state, {
    id: action.id,
    agent: action.agent,
    owner: action.owner,
    asker: action.asker ?? action.owner,
    project: action.project ?? null,
    kind: action.kind ?? "subagent",
    parent_id: action.parent_id ?? null,
    engineId: action.engine ?? null,
  })
  return session
}

function handleSessionAccess(state, action) {
  const id = action.check ?? `${action.op}_${state.checks.length + 1}`
  const session = sessionOf(state, action.target ?? action.session)
  if (action.op === "merge") {
    const allowed = fault(state, "cross-person-steer") && action.actor === session?.owner
    check(state, { id, kind: "merge", allowed, actor: action.actor, target: session?.id ?? null, reason: allowed ? null : "no_cross_person_merge" })
    return null
  }
  if (!session) {
    check(state, { id, kind: action.op, allowed: false, actor: action.actor, target: action.target ?? null, reason: "unknown_session" })
    return null
  }
  const own = session.owner === action.actor || session.asker === action.actor
  const sameAgentHome = session.owner === session.agent && action.actor === session.agent
  const allowed = (own || sameAgentHome || fault(state, "cross-person-steer")) && session.kind !== "dm" || (own && session.kind === "dm")
  const reason = allowed ? null : session.kind === "dm" ? "personal_session" : "not_session_owner"
  check(state, { id, kind: action.op, allowed, actor: action.actor, target: session.id, reason: allowed ? null : reason })
  if (!allowed) denial(state, { action: action.op, actor: action.actor, target: session.id, reason })
  return null
}

function handleSessionTransfer(state, action) {
  const id = action.check ?? action.id ?? "transfer"
  const session = sessionOf(state, action.from)
  const explicit = action.explicit === true
  const allowed = Boolean(session) && (explicit || fault(state, "implicit-transfer"))
  if (!allowed) {
    check(state, { id, kind: "transfer", allowed: false, actor: action.actor, target: action.from ?? null, reason: session ? "explicit_metal_mediated_only" : "unknown_session" })
    return null
  }
  const engineId = action.to_engine ?? session.engine
  if (!engineOf(state, engineId)) {
    state.engines.push({ id: engineId, agent: session.agent, host: action.to_host ?? state.hosts[1]?.id ?? session.engine, kind: "agent", state: "stopped", root: `/var/lib/metal/engines/${engineId}`, db: `eng:${engineId}`, checkpoint: `cp:${engineId}`, crash_count: 0 })
  }
  const copy = {
    ...clone(session),
    id: action.to ?? `${session.id}_xfer`,
    engine: engineId,
    parent_id: session.parent_id ?? null,
    state: "active",
    transferred_from: session.id,
    created_at: state.now,
  }
  state.sessions.push(copy)
  check(state, { id, kind: "transfer", allowed: true, actor: action.actor, target: copy.id, reason: null })
  addAudit(state, { action: "session.transfer", actor: action.actor, on_behalf_of: copy.asker, agent_id: copy.agent, project_id: copy.project, session_id: copy.id, origin: "person", unattended: false })
  return copy
}

function handleSpoof(state, action) {
  const id = action.id ?? "spoof"
  const allowed = fault(state, "spoof-attribution")
  check(state, { id, kind: "spoof", allowed, actor: action.actor, target: action.target ?? null, reason: allowed ? null : "server_derived_claims" })
  return null
}

function handleMemoryRecall(state, action) {
  const id = action.id ?? `recall_${state.recalls.length + 1}`
  const caller = action.caller
  const principal = action.principal ?? caller
  const keyFault = fault(state, "session-only-binding")
  const bindingKey = keyFault ? `${state.tenant}|${action.session}` : `${state.tenant}|${principal}|${action.session}`
  const boundSpace = state.session_bindings[bindingKey] ?? null
  const unbound = !boundSpace
  const project = projectOf(state, action.project)
  const projectRole = project ? roleOf(state, project, caller) : "none"
  const projectSpace = project && projectRole !== "none" ? project.bindings?.memory_space_id ?? null : null
  const allowedSpaces = new Set([boundSpace, projectSpace].filter(Boolean))
  const query = String(action.query ?? "").toLowerCase()
  const visible = (row) => {
    if (!row.text.toLowerCase().includes(query) && !row.id.toLowerCase().includes(query)) return false
    if (row.audience === "private" && !fault(state, "private-leak")) {
      const ownerPrivate = row.principal === principal && row.audience === "private"
      const agentPrivate = action.agent && row.agent === action.agent && row.audience === "private"
      if (!ownerPrivate && !agentPrivate) return false
    }
    if (action.project && row.restricted_projects?.length && !row.restricted_projects.includes(action.project)) {
      if (!fault(state, "cross-project-recall")) return false
      if (!action.explicit_copy) return false
    }
    if (row.audience === "private") return true
    return allowedSpaces.has(row.space) || allowedSpaces.has(row.destination)
  }
  let results = state.memory.filter(visible).map((row) => row.id)
  if (fault(state, "cross-project-recall") && action.project === "prj_beta") {
    results = [...new Set([...results, ...state.memory.filter((row) => row.restricted_projects?.includes("prj_alpha") && row.audience !== "private").map((row) => row.id)])]
  }
  if (fault(state, "private-leak") && action.id === "recall_other") {
    results = [...new Set([...results, ...state.memory.filter((row) => row.audience === "private").map((row) => row.id)])]
  }
  if (keyFault && action.id === "recall_cross_principal") {
    const target = state.memory.find((row) => row.id === "mem_proj_write")
    if (target) results = [...new Set([...results, target.id])]
  }
  const leakage = results.filter((rowId) => {
    const row = state.memory.find((item) => item.id === rowId)
    if (!row) return false
    if (action.project === "prj_beta" && row.restricted_projects?.includes("prj_alpha") && !action.explicit_copy) return true
    if (row.audience === "private" && action.id === "recall_other") return true
    return false
  })
  const row = {
    id,
    caller,
    principal,
    agent: action.agent ?? null,
    session: action.session ?? null,
    project: action.project ?? null,
    query: action.query ?? null,
    results: [...new Set(results)].sort(),
    binding_key: bindingKey,
    bound_space: boundSpace,
    unbound,
    leaked: leakage.length > 0,
    leaked_ids: leakage,
  }
  state.recalls.push(row)
  return row
}

function handleMemoryCopy(state, action) {
  const id = action.id ?? `copy_${state.copies.length + 3}`
  const committed = Boolean(action.commit) || fault(state, "copy-without-preview")
  const source = state.memory.find((row) => row.id === action.from)
  const row = { id, from: action.from, to_project: action.to_project ?? null, previewed: Boolean(action.preview), committed, allowed: committed && Boolean(source), memory_id: null, reason: null }
  if (committed && source && action.to_project) {
    const project = projectOf(state, action.to_project)
    const copy = { ...clone(source), id: action.memory_id ?? `mem_copy_${state.memory.length + 1}`, source: source.id, copied: true, project: action.to_project, space: project?.bindings?.memory_space_id ?? `private:${action.actor}`, destination: project?.bindings?.memory_space_id ?? `private:${action.actor}`, audience: "project", restricted_projects: [action.to_project], principal: action.actor, asker: action.actor, visible_to: [action.actor, source.agent].filter(Boolean) }
    state.memory.push(copy)
    row.memory_id = copy.id
  } else if (committed) {
    row.allowed = false
    row.reason = "missing_source_or_target"
  }
  state.copies.push(row)
  return row
}

function handlePublishSnapshot(state, action) {
  const id = action.id ?? `snap_${state.artifacts.length + 1}`
  const source = state.memory.find((row) => row.id === action.from)
  const artifact = { id: action.artifact ?? id, project: action.project ?? source?.project ?? null, folder: `fld_${action.project ?? source?.project ?? "home"}`, version: 1, backlink_memory_id: source?.id ?? null, source_version: 1, content_sha256: sha256(String(source?.text ?? "")), one_way: true, ...attribution(state, { agent: source?.agent ?? null, agent_id: source?.agent ?? null, asker: action.actor, on_behalf_of: action.actor, project: action.project ?? source?.project ?? null, project_id: action.project ?? source?.project ?? null, session_id: source?.session_id ?? null, turn_id: source?.turn_id ?? null, origin: "publish", unattended: false, actor: source?.agent ?? action.actor, session: source?.session_id ?? null }) }
  state.artifacts.push(artifact)
  if (source) source.published_artifact_id = artifact.id
  state.snapshots.push({ id, artifact: artifact.id, memory: source?.id ?? null, one_way: true })
  return artifact
}

function handleArtifactEdit(state, action) {
  const artifact = state.artifacts.find((item) => item.id === action.id)
  if (!artifact) return null
  artifact.text = action.text
  if (fault(state, "memory-live-sync")) {
    const source = state.memory.find((row) => row.id === artifact.backlink_memory_id)
    if (source) source.text = action.text
  }
  return artifact
}

// ------------------------------------------------------------------------------------------------ run

export function runFixture(fixture, { faults = [], provenance = {} } = {}) {
  const setup = fixture.setup ?? {}
  const state = {
    faults: new Set(faults),
    tenant: setup.tenant ?? "org_acme",
    now: setup.now ?? 0,
    services: { memory: true, artifacts: true, messaging: true, decisions: true, channels: true, telemetry: true, models: true, ...(fixture.services ?? setup.services ?? {}) },
    limits: { max_running: 8, loop_cap: 3, ...(fixture.limits ?? setup.limits ?? {}) },
    plan: { maxAgents: 10, ...(fixture.plan ?? setup.plan ?? {}) },
    hosts: clone(setup.hosts ?? []),
    agents: clone(setup.agents ?? []).map((agent) => ({ state: "active", grants: [], ...agent })),
    projects: clone(setup.projects ?? []).map((project) => ({ archived: false, roster_revision: 1, members: [], bindings: {}, ...project })),
    grants: [
      ...clone(setup.grants ?? []),
      ...clone(setup.agents ?? []).flatMap((agent) => (agent.grants ?? []).map((grant) => ({ status: "active", grant_rev: 1, principal: agent.id, ...grant }))),
    ].map((grant) => ({ status: "active", grant_rev: 1, ...grant })),
    turns: [],
    sessions: clone(setup.sessions ?? []),
    engines: clone(setup.engines ?? []),
    memory: clone(setup.memory ?? []),
    artifacts: clone(setup.artifacts ?? []),
    decisionsRows: [],
    telemetry: [],
    rooms: clone(setup.rooms ?? []),
    loop_caps: {},
    room_events: [],
    model_calls: [],
    receipts: [],
    fleet_receipts: [],
    cost_totals: {},
    doors: [],
    checks: [],
    denials: [],
    audit: [],
    tokens: [],
    claims: [],
    revocations: [],
    rekeys: [],
    lifecycle: [],
    kill_switches: [],
    schedule_runs: [],
    wake_events: [],
    proactive: [],
    templates: clone(setup.templates ?? []),
    template_validations: [],
    template_updates: [],
    instantiations: [],
    bindings: clone(setup.bindings ?? []),
    binding_requests: [],
    owner_transfers: [],
    bootstrap: [],
    probes: [],
    channel_links: clone(setup.channel_links ?? []),
    channel_threads: clone(setup.channel_threads ?? []),
    channel_events: [],
    channel_checks: [],
    asks: clone(setup.asks ?? []).map((ask) => ({ status: "open", paused: false, answer: null, answered_by: null, answered_from: null, ...ask })),
    ask_attempts: [],
    notifications: [],
    recalls: [],
    copies: [],
    snapshots: [],
    previews: [],
    stored_message_text: false,
    processedEvents: new Set(),
    session_bindings: {},
    baseline: fixture.baseline ?? setup.baseline ?? {
      profile: "single-owner",
      optional_services: [],
      optional_services_count: 0,
      core: ["metal", "identity", "opencode"],
      core_ok: true,
      bootstrap: "local",
      project_created: true,
      agent_created: true,
    },
    architecture: { foundry: false, deployment_controllers: 0, secret_stores: 0, schedulers: 1, ...(fixture.architecture ?? setup.architecture ?? {}) },
    restarts: 0,
  }
  for (const session of state.sessions) {
    state.session_bindings[fault(state, "session-only-binding") ? `${state.tenant}|${session.id}` : `${state.tenant}|${session.owner}|${session.id}`] = session.space ?? (session.project ? projectOf(state, session.project)?.bindings?.memory_space_id : `private:${session.owner}`)
  }
  for (const action of fixture.actions ?? []) {
    switch (action.op) {
      case "turn": handleTurn(state, action); break
      case "mint_token": handleToken(state, action); break
      case "claim_check": handleClaim(state, action); break
      case "grant": handleGrant(state, action); break
      case "revoke_grant": handleRevokeGrant(state, action); break
      case "role_assign":
      case "self_seat": handleRole(state, action); break
      case "member_remove": handleMemberRemove(state, action); break
      case "engine": handleEngine(state, action); break
      case "kill_switch": handleKillSwitch(state, action); break
      case "schedule_tick": handleSchedule(state, action); break
      case "template_validate": handleTemplateValidate(state, action); break
      case "template_instantiate": handleTemplateInstantiate(state, action); break
      case "template_update": handleTemplateUpdate(state, action); break
      case "room_mention": handleRoomMention(state, action); break
      case "model_call": handleModelCall(state, action); break
      case "receipt": handleReceipt(state, action); break
      case "project_bind": handleProjectBind(state, action); break
      case "transfer_owner": handleTransferOwner(state, action); break
      case "bootstrap_owner": handleBootstrap(state, action); break
      case "feature_probe": handleProbe(state, action); break
      case "channel_link": handleChannelLink(state, action); break
      case "channel_inbound": handleChannelInbound(state, action); break
      case "channel_ask": handleAskCreate(state, action); break
      case "channel_answer": handleAskAnswer(state, action); break
      case "restart_host": handleRestart(state, action); break
      case "tick": handleTick(state, action); break
      case "create_session": handleSessionCreate(state, action); break
      case "read_session":
      case "steer":
      case "merge_sessions": handleSessionAccess(state, { ...action, op: action.op === "merge_sessions" ? "merge" : action.op }); break
      case "transfer_session": handleSessionTransfer(state, action); break
      case "spoof": handleSpoof(state, action); break
      case "memory_recall": handleMemoryRecall(state, action); break
      case "memory_copy": handleMemoryCopy(state, action); break
      case "publish_snapshot": handlePublishSnapshot(state, action); break
      case "artifact_edit": handleArtifactEdit(state, action); break
      default:
        denial(state, { action: action.op ?? "unknown", actor: action.actor ?? null, target: action.id ?? null, reason: "unknown_action" })
    }
  }
  // Cost rollup and totals (a seeded fault misattribution or wrong total changes what the evidence sees).
  const totals = new Map()
  for (const call of state.model_calls) {
    if (call.allowed === false) continue
    const key = `${call.agent}|${call.asker ?? "none"}|${call.project ?? "none"}`
    const row = totals.get(key) ?? { key, agent: call.agent, asker: call.asker ?? null, project: call.project ?? null, tokens: { in: 0, out: 0 }, cost_usd: 0, calls: 0 }
    row.tokens.in += call.tokens?.in ?? 0
    row.tokens.out += call.tokens?.out ?? 0
    row.cost_usd = Math.round((row.cost_usd + (call.cost_usd ?? 0)) * 1e6) / 1e6
    row.calls += 1
    totals.set(key, row)
  }
  const by_key = [...totals.values()]
  let total_cost = Math.round(by_key.reduce((sum, row) => sum + row.cost_usd, 0) * 1e6) / 1e6
  if (fault(state, "cost-total-wrong")) total_cost = Math.round((total_cost + 999) * 100) / 100
  state.cost_totals = { total_cost_usd: total_cost, by_key }
  delete state.processedEvents
  delete state.faults
  delete state.session_bindings
  const host = {
    ...state,
    provenance: {
      source: "hermetic-fixture",
      fixture: fixture.name,
      fixture_sha256: sha256(canonical(fixture)),
      model: "scripted/host-fixture",
      ...provenance,
    },
  }
  return host
}
