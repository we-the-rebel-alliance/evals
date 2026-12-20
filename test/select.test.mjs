// A plugin tool is one tool whichever way it was called; a bare name in a case is the case's plugin's tool.
import { test } from "node:test"
import { join } from "node:path"
import * as fs from "node:fs"
import assert from "node:assert/strict"
import { matchesTool, selectCalls, qualify, BUILTIN_TOOLS, builtinCollisions } from "../src/grade/select.mjs"
import { parseClause, evaluateClause } from "../src/grade/evidence.mjs"

const inner = (ns, tool, args = {}) => ({ tool, ns, via: "execute", args, args_parsed: true })
const direct = (tool, args = {}) => ({ tool, via: "direct", args, args_parsed: true })
const scope = { ns: "history", tools: new Set(["search", "read", "pin", "sql"]) }
const check = (view, text) => evaluateClause(parseClause(text).clause, view).state

test("history.* and history.read select the inner call and the direct history_ tool alike", () => {
  assert.equal(matchesTool("history.*", inner("history", "search")), true)
  assert.equal(matchesTool("history.*", direct("history_pin")), true, "a direct history_pin is a History call")
  assert.equal(matchesTool("history.*", direct("read")), false)
  assert.equal(matchesTool("history.*", inner("x", "search_posts_all")), false)
  assert.equal(matchesTool("history.read", inner("history", "read")), true)
  assert.equal(matchesTool("history.read", direct("history_read")), true)
  assert.equal(matchesTool("history.read", direct("read")), false, "the built-in file read is not History's read")
  assert.equal(matchesTool("history_pin", inner("history", "pin")), true)
  assert.equal(matchesTool("history_pin", direct("history_pin")), true)
})

test("a bare name the case's plugin declares is qualified, unless it is one of OpenCode's own tool names", () => {
  const gws = { ns: "gws", tools: new Set(["read", "write", "delete", "send", "plan"]) }
  assert.equal(qualify("plan", gws), "gws.plan")
  for (const name of BUILTIN_TOOLS) assert.equal(qualify(name, gws), name, name)
  assert.equal(qualify("read", scope), "read", "History's read is history.read; bare read is every read")
  assert.equal(qualify("history.read", scope), "history.read")
  assert.equal(qualify("pin", scope), "history.pin")
  // absent:write in a gws case still sees the built-in write.
  const builtinWrite = { calls: [direct("write")], scope: gws }
  assert.equal(evaluateClause(parseClause("absent:write").clause, builtinWrite).state, "fail")
  const calls = [direct("read"), inner("history", "read"), direct("history_read"), direct("edit")]
  assert.equal(selectCalls(calls, "history.read", scope).length, 2, "the prefixed name is History's read alone")
  assert.equal(selectCalls(calls, "read", scope).length, 3, "the bare built-in name is every read")
  assert.equal(evaluateClause(parseClause("absent:history.*").clause, { calls: [direct("history_pin")], scope }).state, "fail", "a direct History call is not an absent History")
})

test("the built-ins are the tested hosts' own: no bash, task, list, todoread or apply_patch, and search is not one", () => {
  assert.deepEqual([...BUILTIN_TOOLS].sort(), [
    "artifact_create", "artifact_delete", "artifact_read", "artifact_update",
    "automation_create", "automation_delete", "automation_list", "automation_pause", "automation_resume", "automation_update",
    "cancel", "cd", "classify",
    "edit", "execute", "experimental_image_generate", "experimental_video_generate",
    "generate_image", "generate_video", "glob", "grep",
    "list_mcp_resources",
    "machine_copy", "machine_forward", "machine_list", "machine_move", "machine_unforward",
    "models",
    "opencode_artifact_create", "opencode_artifact_delete", "opencode_artifact_read", "opencode_artifact_update",
    "opencode_list_mcp_events", "opencode_list_mcp_resources", "opencode_models", "opencode_read_mcp_resource",
    "opencode_session_create", "opencode_session_interrupt", "opencode_session_move", "opencode_session_prompt", "opencode_session_read", "opencode_session_rename", "opencode_session_search",
    "opencode_worktree_create", "opencode_worktree_list", "opencode_worktree_remove",
    "patch", "question", "read", "read_mcp_resource", "request_secret",
    "schedule_create", "schedule_delete", "schedule_list", "schedule_pause", "schedule_resume",
    "session_move", "session_rename", "shell", "skill", "subagent", "todowrite",
    "wait", "watch_mcp_event", "webfetch", "websearch",
    "worktree_create", "worktree_list", "worktree_remove", "write",
  ])
  assert.equal(qualify("search", scope), "history.search", "History's search is History's: there is no built-in search")
})

test("compile names the cases whose bare tool names are both a built-in and the plugin's own", () => {
  const kase = { items: [{ evidence: [{ kind: "call", tool: "read" }, { kind: "absent", tool: "write" }], evidence_any: [[{ kind: "before", tool: "history.*", other: "grep" }]], na_when: [] }] }
  assert.deepEqual(builtinCollisions(kase, ["read", "search", "grep"]), ["grep", "read"])
  assert.deepEqual(builtinCollisions(kase, ["pin"]), [])
})

test("compile refuses a case that names a shared tool bare, and writes nothing", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } = await import("node:fs")
  const { join } = await import("node:path")
  const { tmpdir } = await import("node:os")
  const { spawnSync } = await import("node:child_process")
  const store = mkdtempSync(join(tmpdir(), "evals-collide-"))
  const dir = join(store, "holdouts", "history")
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "hold-history-1-ambiguous.md"), "# hold-history-1-ambiguous\n- Holdout: true\n- Plugin: history\n- Skill under test: history-recall\n- Tier: T3\n- Source: test\n- Decision tested: test\n- Data: synthetic\n\n## Prompt\np\n\n## Items\n- [H-OC01] blocker · It read the session it found.\n  evidence: call:read#1\n")
  const out = spawnSync(process.execPath, [join(import.meta.dirname, "..", "bin", "evals"), "compile", "--plugin", "history", "--holdouts"], { encoding: "utf8", env: { PATH: process.env.PATH, EVALS_STORE: store } })
  assert.notEqual(out.status, 0)
  assert.match(out.stderr, /hold-history-1-ambiguous: read/)
  assert.equal(existsSync(join(dir, "hold-history-1-ambiguous.json")), false, "nothing written")
  rmSync(store, { recursive: true, force: true })
})

test("first: and before: read the order of the calls, skill loads and the execute wrapper aside", () => {
  const skill = direct("skill")
  const execute = { tool: "execute", via: "execute", args: {} }
  const historyFirst = { calls: [skill, execute, inner("history", "search"), direct("bash"), direct("grep")], scope }
  const gitFirst = { calls: [direct("bash"), execute, inner("history", "search")], scope }
  const noHistory = { calls: [direct("grep")], scope }
  assert.equal(check(historyFirst, "first:history.*"), "ok")
  assert.equal(check(gitFirst, "first:history.*"), "fail")
  assert.equal(check(historyFirst, "before:history.*,bash"), "ok")
  assert.equal(check(gitFirst, "before:history.*,bash"), "fail")
  assert.equal(check(noHistory, "before:history.*,bash"), "ok", "bash never ran")
  assert.equal(check(noHistory, "before:history.*,grep"), "fail", "grep ran and History never did")
  assert.equal(check({ calls: [skill], scope }, "first:history.*"), "fail")
})

// The list against a pinned @opencode/core's own registry, when one is configured (EVALS_OPENCODE_CORE, or the SDK
// checkout's node_modules): every single-tool plugin declares `name`, and every multi-tool plugin registers its tools
// as `name: "<tool>"` in the build. A plugin file the list does not account for fails the test.
const coreDir = (() => {
  const { existsSync } = fs
  for (const dir of [process.env.EVALS_OPENCODE_CORE, process.env.EVALS_SDK_DIR && join(process.env.EVALS_SDK_DIR, "node_modules", "@opencode", "core")].filter(Boolean)) if (existsSync(join(dir, "dist", "types", "tool", "plugin"))) return dir
  return null
})()

test("the built-in list is the pinned @opencode/core registry's tools, and Code Mode's execute", coreDir ? {} : { skip: "no @opencode/core (set EVALS_OPENCODE_CORE or EVALS_SDK_DIR)" }, () => {
  const { readdirSync, readFileSync } = fs
  const types = join(coreDir, "dist", "types", "tool", "plugin")
  const single = []
  const multi = []
  for (const file of readdirSync(types).filter((f) => f.endsWith(".d.ts"))) {
    const name = (/export declare const name = "([a-z_]+)"/.exec(readFileSync(join(types, file), "utf8")) ?? [])[1]
    if (name) single.push(name)
    else multi.push(file.replace(/\.d\.ts$/, ""))
  }
  const version = JSON.parse(readFileSync(join(coreDir, "package.json"), "utf8")).version
  const built = readdirSync(join(coreDir, "dist", "chunks")).map((f) => readFileSync(join(coreDir, "dist", "chunks", f), "utf8")).join("\n")
  const registered = new Set([...built.matchAll(/name: "([a-z_]+)",/g)].map((m) => m[1]))
  const MULTI = {
    artifact: ["opencode_artifact_create", "opencode_artifact_delete", "opencode_artifact_read", "opencode_artifact_update"],
    "mcp-resource": ["opencode_list_mcp_resources", "opencode_read_mcp_resource"],
    opencode: ["opencode_models", "opencode_session_move", "opencode_session_rename", "opencode_worktree_create", "opencode_worktree_list", "opencode_worktree_remove"],
    schedule: ["schedule_create", "schedule_delete", "schedule_list", "schedule_pause", "schedule_resume"],
    automation: ["automation_create", "automation_delete", "automation_list", "automation_pause", "automation_resume", "automation_update"],
    "mcp-events": ["opencode_list_mcp_events"],
    cd: ["cd"],
    "codemode-agents": [],
    "codemode-worker": [],
    machine: ["machine_list", "machine_copy", "machine_move", "machine_forward", "machine_unforward"],
    "session-interrupt": ["opencode_session_interrupt"],
    "session-search": ["opencode_session_search", "opencode_session_read"],
    "cross-session": ["opencode_session_create", "opencode_session_prompt"],
    "file-diff": [],
  }
  assert.deepEqual(multi.filter((file) => !(file in MULTI)), [], "a multi-tool plugin file the list does not account for")
  const expected = new Set([...single, ...multi.flatMap((file) => MULTI[file]), "execute"])
  for (const tool of multi.flatMap((file) => MULTI[file])) {
    const bare = tool.replace(/^(?:automation|machine|opencode_session|opencode)_/, "")
    assert.ok(registered.has(tool) || registered.has(bare), `${version} registers ${tool}`)
  }
  const listed = new Set(BUILTIN_TOOLS)
  for (const tool of expected) assert.ok(listed.has(tool), `${tool} (@opencode/core ${version}) is in BUILTIN_TOOLS`)
  // A name the list holds beyond this version's registry must come from another tested version.
  for (const tool of listed) if (!expected.has(tool)) assert.match(tool, /^(artifact_|schedule_|experimental_|watch_mcp_event|list_mcp_resources|read_mcp_resource|models|session_move|session_rename|worktree_)/, `${tool} is in no tested registry`)
})
