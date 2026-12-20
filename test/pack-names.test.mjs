// Every committed pack names its plugin by the organisation's package (evals#43): no pack names the personal account,
// and a pack with no organisation package says why.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { packIds } from "../src/pack/from-plugin.mjs"

const ROOT = join(import.meta.dirname, "..")
const packs = packIds(ROOT).map((id) => {
  const text = readFileSync(join(ROOT, "packs", id, "pack.json"), "utf8")
  return { id, text, pack: JSON.parse(text) }
})

test("every pack's plugin is the organisation's package, and no pack names the personal account", () => {
  assert.ok(packs.length > 0, "there are packs to check")
  for (const { id, text } of packs) assert.doesNotMatch(text, /@joe-broadhead/, `${id}: the pack still names the personal account`)
  for (const { id, pack } of packs) {
    if (pack.package === null) continue
    assert.equal(pack.package, `@we-the-rebel-alliance/${id}-plugin`, `${id}: the plugin's organisation package`)
  }
})

test("the only packs with no organisation package are the retired plugins and the host scenario pack, and each says why", () => {
  const unowned = packs.filter(({ pack }) => pack.package === null && pack.kind !== "host").map(({ id }) => id)
  assert.deepEqual(unowned, ["history", "jobs"], "a plugin that moved to the organisation has its package named")
  for (const { id, pack } of packs.filter(({ pack }) => pack.package === null && pack.kind !== "host")) {
    assert.ok((pack.notes ?? []).some((note) => note.startsWith("Retired:")), `${id}: a pack with no organisation package records why`)
  }
  const host = packs.filter(({ pack }) => pack.kind === "host")
  assert.deepEqual(host.map(({ id }) => id), ["agent"])
  for (const { id, pack } of host) assert.ok((pack.notes ?? []).some((note) => note.startsWith("Host scenario pack:")), `${id}: the host pack records its kind`)
})
