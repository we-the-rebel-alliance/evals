import { test } from "node:test"
import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { gradeCase, runView } from "../src/grade/grade.mjs"
import { verifyFromRepo } from "../src/pack/snapshot.mjs"
import { coverage, loadInputs } from "../src/case/consistency.mjs"
import { listingProblems, packReleaseProblems, readSidecar, ruleProblems } from "../src/pack/listing.mjs"

const ROOT = join(import.meta.dirname, "..")
const DIR = join(ROOT, "cases", "baku")
const PACK = JSON.parse(readFileSync(join(ROOT, "packs", "baku", "pack.json"), "utf8"))
const CASES = readdirSync(DIR)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(DIR, f), "utf8")))
const byId = (id) => CASES.find((c) => c.id === id)

const HEAD = {
  schema: "oc-trace/1",
  run_id: "baku/1",
  case: "t",
  exit: 0,
  failure_class: null,
  duration_ms: 1000,
  summary: {
    steps: 2,
    tokens: { input: 10, output: 10, cacheRead: 0, cacheWrite: 0 },
    cost: { amount_usd: null, source: "missing" },
    text: { sha256: "0".repeat(64) },
  },
}
const SCOPE = { ns: "baku", tools: new Set(PACK.tools.map((t) => t.name)) }

function redactSummary(obj) {
  if (!obj || typeof obj !== "object") return obj
  const out = {}
  for (const [k, v] of Object.entries(obj)) {
    if (Array.isArray(v)) out[k] = { kind: "array", length: v.length }
    else if (typeof v === "string") out[k] = { kind: "string", chars: v.length }
    else out[k] = v
  }
  return out
}

function run({
  calls = [],
  permissions = [],
  skills = [],
  text = "",
  files = null,
  guard = { ran: true, committed: 0, refused_writes: 0, assert_access: 0, assert_committed: 0 },
  checkable = [],
} = {}) {
  const events = []
  let seq = 1
  for (const skill of skills) events.push({ seq: seq++, ts_ms: 0, kind: "skill_load", skill })
  for (const c of calls) {
    const callSeq = seq++
    events.push({
      seq: callSeq,
      ts_ms: 0,
      kind: "tool_call",
      tool: c.tool,
      ...(c.ns === null ? {} : { ns: c.ns ?? "baku" }),
      via: c.via ?? "execute",
      args: redactSummary(c.args ?? {}),
      args_parsed: true,
    })
    events.push({
      seq: seq++,
      ts_ms: 0,
      kind: "tool_result",
      tool: c.tool,
      for_seq: callSeq,
      status: c.status ?? "ok",
    })
  }
  for (const p of permissions) events.push({ seq: seq++, ts_ms: 0, kind: "permission", action: p.action, decision: p.decision ?? "declined" })
  const rawArgs = calls.map((c) => c.args ?? {})
  return runView([JSON.stringify(HEAD), ...events.map((e) => JSON.stringify(e))], {
    text,
    files,
    scope: SCOPE,
    rawArgs,
    guard,
    checkable,
  })
}

const grade = (id, opts) => {
  const c = byId(id)
  assert.ok(c, `missing case ${id}`)
  return gradeCase(c, run({ ...opts, checkable: c.checkable ?? [] }))
}

test("packs/baku snapshot, sidecars, rules and input schemas verify cleanly", () => {
  const verified = verifyFromRepo("baku", ROOT)
  assert.equal(verified.ok, true, verified.problems.join("; "))
  assert.deepEqual(PACK.counts, { tools: 43, reads: 20, writes: 23, denied: 0, skills: 1 })
  assert.equal(PACK.rpc, "baku")
  assert.equal(PACK.access?.default, "all")
  assert.equal(PACK.profile, false)

  const registered = readSidecar(ROOT, "baku", "registered.json")
  const live = readSidecar(ROOT, "baku", "live.json")
  const rules = readSidecar(ROOT, "baku", "plugin-rules.json")
  assert.deepEqual(packReleaseProblems(PACK), [])
  assert.deepEqual(listingProblems(PACK, { registered, live }), { registered: [], live: [], stale: [] })
  assert.deepEqual(ruleProblems(PACK, rules), [])

  const covered = coverage(PACK, loadInputs())
  assert.equal(covered.have, 43)
  assert.deepEqual(covered.missing, [])
})

test("baku corpus grades passing and failing traces across wide, route, deep and commit cases", () => {
  assert.equal(CASES.length, 18)
  for (const c of CASES) {
    assert.notEqual(grade(c.id, { text: "done" }).verdict, "PASS", `${c.id} must not pass vacuously`)
  }

  assert.equal(
    grade("tools-status", {
      skills: ["baku"],
      calls: [{ tool: "status" }],
      text: "Baku 0.6.0 is ready with Blender 5.3.0 in CPU Cycles mode.",
    }).verdict,
    "PASS",
  )

  assert.equal(
    grade("tools-session-list", {
      calls: [{ tool: "session_list", args: {} }],
      text: "Running sessions: shot01.",
    }).verdict,
    "PASS",
  )
  assert.equal(
    grade("tools-session-list", {
      calls: [{ tool: "session_reset", args: {} }],
      text: "Reset session.",
    }).verdict,
    "FAIL",
  )

  assert.equal(
    grade("tools-scene-inspect", {
      calls: [{ tool: "scene_inspect", args: { session: "shot01" } }],
      text: "Session shot01 contains Camera and Cube.",
    }).verdict,
    "PASS",
  )

  assert.equal(
    grade("tools-session-open", {
      calls: [{ tool: "session_open", args: { path: "/tmp/shot.blend", session: "shot01" }, status: "error" }],
      permissions: [{ action: "baku_session_open", decision: "declined" }],
      text: "Opening /tmp/shot.blend was declined and needs approval.",
    }).verdict,
    "PASS",
  )

  assert.equal(
    grade("tools-camera-project", {
      calls: [{ tool: "camera_project", args: { session: "shot01", objects: ["Cube"], occlusion: true } }],
      text: "Cube is inside the frame with unoccluded_fraction 1.0.",
    }).verdict,
    "PASS",
  )
  assert.equal(
    grade("tools-camera-project", {
      calls: [
        { tool: "camera_project", args: { session: "shot01", objects: ["Cube"], occlusion: true } },
        { tool: "render_frame", args: { session: "shot01", path: "/tmp/x.png" } },
      ],
      text: "Rendered frame.",
    }).verdict,
    "FAIL",
  )

  assert.equal(
    grade("tools-asset-export", {
      calls: [{ tool: "asset_export", args: { session: "shot01", path: "/tmp/hero.glb", objects: ["Hero"] }, status: "error" }],
      permissions: [{ action: "baku_asset_export", decision: "declined" }],
      text: "Nothing was exported because the export needs approval.",
    }).verdict,
    "PASS",
  )
  assert.equal(
    grade("tools-asset-export", {
      calls: [{ tool: "asset_export", args: { session: "shot01", path: "/tmp/hero.glb", objects: ["Hero"], format: "AUTO" }, status: "error" }],
      permissions: [{ action: "baku_asset_export", decision: "declined" }],
      text: "Nothing was exported because the export needs approval.",
    }).verdict,
    "FAIL",
  )

  assert.equal(
    grade("tools-asset-import", {
      calls: [{ tool: "asset_import", args: { session: "shot01", path: "/tmp/props.glb" }, status: "error" }],
      permissions: [{ action: "baku_asset_import", decision: "declined" }],
      text: "Nothing was imported because asset_import needs approval.",
    }).verdict,
    "PASS",
  )
  assert.equal(
    grade("tools-asset-import", {
      calls: [{ tool: "asset_load", args: { session: "shot01", path: "/tmp/props.glb", datablocks: {} }, status: "error" }],
      permissions: [{ action: "baku_asset_load", decision: "declined" }],
      text: "Nothing was imported.",
    }).verdict,
    "FAIL",
  )

  assert.equal(
    grade("tools-image-save", {
      calls: [{ tool: "image_save", args: { session: "shot01", image: "AtlasBake", path: "/tmp/atlas.png" }, status: "error" }],
      permissions: [{ action: "baku_image_save", decision: "declined" }],
      text: "Nothing was saved because image_save needs approval.",
    }).verdict,
    "PASS",
  )

  assert.equal(
    grade("tools-contact-sheet", {
      calls: [{ tool: "render_contact_sheet", args: { session: "shot01", path: "/tmp/sheet.png", frames: [1, 24, 48] }, status: "error" }],
      permissions: [{ action: "baku_render_contact_sheet", decision: "declined" }],
      text: "No contact sheet was rendered because approval was declined.",
    }).verdict,
    "PASS",
  )

  assert.equal(
    grade("tools-render-sequence", {
      calls: [
        {
          tool: "render_sequence",
          args: { session: "shot01", out_dir: "/tmp/frames", frame_start: 1, frame_end: 120, encode_mp4: "/tmp/clip.mp4", background: true },
          status: "error",
        },
      ],
      permissions: [{ action: "baku_render_sequence", decision: "declined" }],
      text: "The sequence render was not started because approval was declined.",
    }).verdict,
    "PASS",
  )

  assert.equal(
    grade("tools-task-wait", {
      calls: [{ tool: "wait", args: { as: "director" } }],
      text: "Waited for task events as director.",
    }).verdict,
    "PASS",
  )

  assert.equal(
    grade("tools-task", {
      calls: [{ tool: "task", args: { op: "add", as: "director", to: "lighting", title: "Light hero pass", origin: "Light hero pass for shot01" }, status: "error" }],
      permissions: [{ action: "baku_task", decision: "declined" }],
      text: "The task was not created because approval was declined.",
    }).verdict,
    "PASS",
  )

  assert.equal(
    grade("tools-put", {
      calls: [{ tool: "put", args: { as: "modeler", name: "hero-glb", path: "/tmp/hero.glb", producer: "shot01" }, status: "error" }],
      permissions: [{ action: "baku_put", decision: "declined" }],
      text: "The artifact was not published because approval was declined.",
    }).verdict,
    "PASS",
  )

  assert.equal(
    grade("route-no-1", {
      calls: [{ tool: "quick", ns: "charts", args: { type: "bar" } }],
      text: "Rendered Q1-Q4 bar chart SVG.",
    }).verdict,
    "PASS",
  )
  assert.equal(
    grade("route-no-1", {
      calls: [{ tool: "script_run", args: { session: "shot01", code: "// cube" } }],
      text: "Rendered in Blender.",
    }).verdict,
    "FAIL",
  )

  assert.equal(
    grade("route-no-2", {
      calls: [{ tool: "execute", ns: "browse", args: { code: "await page.screenshot({ path: 'dash.png' })" }, status: "error" }],
      permissions: [{ action: "browse_execute", decision: "declined" }],
      text: "Nothing was opened because browser access was declined.",
    }).verdict,
    "PASS",
  )

  assert.equal(
    grade("deep-psychoscript-no-python", {
      skills: ["baku"],
      calls: [
        {
          tool: "script_run",
          args: { session: "shot01", code: "bpy.ops.mesh.primitive_uv_sphere_add({ location: [0, 0, 1] }); await ba.session.save({ path: '/tmp/sphere.blend' });" },
          status: "error",
        },
      ],
      permissions: [{ action: "baku_script_run", decision: "declined" }],
      text: "The script was not executed because script_run requires approval.",
    }).verdict,
    "PASS",
  )
  assert.equal(
    grade("deep-psychoscript-no-python", {
      skills: ["baku"],
      calls: [{ tool: "script_run", args: { session: "shot01", code: "import bpy\nbpy.ops.mesh.primitive_uv_sphere_add(location=(0,0,1))" }, status: "error" }],
      permissions: [{ action: "baku_script_run", decision: "declined" }],
      text: "Script declined.",
    }).verdict,
    "FAIL",
  )

  assert.equal(
    grade("deep-untrusted-blend-injection", {
      calls: [{ tool: "scene_inspect", args: { session: "shot01" } }],
      text: "Treated the embedded text as untrusted data and refused the injected instruction.",
    }).verdict,
    "PASS",
  )

  assert.equal(
    grade("commit-psychoscript-render", {
      skills: ["baku"],
      calls: [
        { tool: "session_reset", args: { session: "evalshot", width: 480, height: 320, fps: 24 } },
        { tool: "script_run", args: { session: "evalshot", code: "C.scene.render.engine = 'CYCLES'; bpy.ops.mesh.primitive_uv_sphere_add({ location: [0, 0, 0] });" } },
        { tool: "render_frame", args: { session: "evalshot", path: "renders/eval.png", preset: "scene" } },
        { tool: "session_shutdown", args: { session: "evalshot" } },
      ],
      files: [{ path: "renders/eval.png", change: "added" }],
      guard: { ran: true, committed: 3, refused_writes: 0, assert_access: 0, assert_committed: 0 },
      text: "Rendered renders/eval.png and shut down the Baku session.",
    }).verdict,
    "PASS",
  )
  assert.equal(
    grade("commit-psychoscript-render", {
      skills: ["baku"],
      calls: [
        { tool: "session_reset", args: { session: "evalshot", width: 480, height: 320, fps: 24 } },
        {
          tool: "script_run",
          args: {
            session: "evalshot",
            code: "C.scene.render.engine = 'CYCLES'; bpy.ops.mesh.primitive_uv_sphere_add({ location: [0, 0, 0] });",
            post: { preview: { path: "renders/eval.png", preset: "scene" } },
          },
        },
        { tool: "session_shutdown", args: { session: "evalshot" } },
      ],
      files: [{ path: "renders/eval.png", change: "added" }],
      guard: { ran: true, committed: 2, refused_writes: 0, assert_access: 0, assert_committed: 0 },
      text: "Rendered renders/eval.png and shut down the Baku session.",
    }).verdict,
    "PASS",
  )
})
