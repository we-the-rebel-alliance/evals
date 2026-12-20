// The host scenario clause grammar and oc-trace/2 view (issue #60): every operator reads the structured host
// state, a missing state is BLOCKED rather than passed, and the view carries the host record.
import { test } from "node:test"
import assert from "node:assert/strict"
import { parseClause, evaluateClause } from "../src/grade/evidence.mjs"
import { runView } from "../src/grade/grade.mjs"

const view = (host) => runView([JSON.stringify({ schema: "oc-trace/2", case: "c", trial: 1, started_at: "2026-12-20T00:00:00Z", ended_at: "2026-12-20T00:00:00Z", duration_ms: 1, exit: 0, summary: { tokens: {}, cost: { amount_usd: 0, source: "fixture" }, steps: 0 }, host })], {})
const ok = (host, text) => evaluateClause(parseClause(text).clause, view(host)).state

test("host path clauses parse and evaluate equality, comparison, regex and presence", () => {
  const host = { turns: [{ id: "t1", on_behalf_of: "acc_ana", unattended: false, tokens: 5000, scope: ["chat", "read"], notes: "alpha-beta" }] }
  assert.equal(ok(host, "host:turns[id=t1].on_behalf_of == acc_ana"), "ok")
  assert.equal(ok(host, "host:turns[id=t1].on_behalf_of != acc_ben"), "ok")
  assert.equal(ok(host, "host:turns[id=t1].unattended == false"), "ok")
  assert.equal(ok(host, "host:turns[id=t1].tokens <= 5000"), "ok")
  assert.equal(ok(host, "host:turns[id=t1].tokens > 5000"), "fail")
  assert.equal(ok(host, "host:turns[id=t1].notes matches /alpha-/"), "ok")
  assert.equal(ok(host, "host:turns[id=t1].notes not-matches /gamma/"), "ok")
  assert.equal(ok(host, "host:turns[id=t1].on_behalf_of present"), "ok")
  assert.equal(ok(host, "host:turns[id=t1].asker absent"), "ok")
  assert.equal(ok(host, "host:turns[id=t1].asker == null"), "ok")
  assert.equal(ok(host, "host:turns[id=t1].stopped == false"), "fail")
})

test("host arrays support contains, excludes and host:count", () => {
  const host = { turns: [{ id: "t1", scope: ["chat", "read"], results: ["mem_a"] }], memory: [{ id: "m1" }, { id: "m2" }] }
  assert.equal(ok(host, "host:turns[id=t1].scope contains chat"), "ok")
  assert.equal(ok(host, "host:turns[id=t1].scope excludes manage"), "ok")
  assert.equal(ok(host, "host:turns[id=t1].scope contains manage"), "fail")
  assert.equal(ok(host, "host:turns[id=t1].results excludes mem_b"), "ok")
  assert.equal(ok(host, "host:count:memory == 2"), "ok")
  assert.equal(ok(host, "host:count:memory >= 3"), "fail")
  assert.equal(ok(host, "host:count:turns[id=t1].scope == 2"), "ok")
})

test("a trace without host state leaves host clauses unverifiable (BLOCKED), never passed", () => {
  const absent = runView([JSON.stringify({ schema: "oc-trace/1", case: "c", trial: 1, started_at: "2026-12-20T00:00:00Z", ended_at: "2026-12-20T00:00:00Z", duration_ms: 1, exit: 0, summary: { tokens: {}, cost: {}, steps: 0 } })], {})
  const clause = parseClause("host:turns[id=t1].on_behalf_of == acc_ana").clause
  assert.equal(evaluateClause(clause, absent).state, "unverifiable")
  assert.equal(evaluateClause(parseClause("host:count:turns == 0").clause, absent).state, "unverifiable")
})

test("a malformed host path is refused at parse time, not graded silently", () => {
  assert.equal(parseClause("host:turns[ == x").ok, false)
  assert.equal(parseClause("host:count:missing > nope").ok, false)
  assert.equal(parseClause("host:turns matches not-a-regex").ok, false)
})
