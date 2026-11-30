// The contract: every repository states what it is for, what it publishes, what it consumes and who runs it.
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = join(import.meta.dirname, "..")
const LABELS = ["For", "Not for", "Publishes", "Consumes", "Run by"]

const sectionOf = (text, heading) => {
  const start = text.search(new RegExp(`^## ${heading}\\s*$`, "m"))
  if (start === -1) return null
  const from = text.indexOf("\n", start) + 1
  const rest = text.slice(from)
  const end = rest.search(/^## /m)
  return end === -1 ? rest : rest.slice(0, end)
}

const linesOf = (text, where) => {
  const found = [...text.matchAll(/^- \*\*([^*]+):\*\* (.+)$/gm)]
  assert.deepEqual(
    found.map((match) => match[1]),
    LABELS,
    `${where} does not state the five lines in order`,
  )
  for (const match of found) assert.ok(match[2].trim().length > 0, `${where}'s **${match[1]}:** line says nothing`)
  return found.map((match) => `${match[1]}: ${match[2].trim()}`)
}

test("the README states the contract, after What it does", () => {
  const readme = readFileSync(join(ROOT, "README.md"), "utf8")
  assert.ok(readme.indexOf("## What it does") !== -1, "README.md has no ## What it does section")
  assert.ok(readme.indexOf("## What it does") < readme.indexOf("## Contract"), "## Contract is not after ## What it does")
  const section = sectionOf(readme, "Contract")
  assert.ok(section, "README.md has no ## Contract section")
  assert.deepEqual(
    linesOf(section, "README.md").map((line) => line.split(":")[0]),
    LABELS,
  )
})

test("the docs page says the same five lines in full", () => {
  const readme = readFileSync(join(ROOT, "README.md"), "utf8")
  const page = readFileSync(join(ROOT, "docs", "reference", "contract.md"), "utf8")
  assert.deepEqual(linesOf(page, "docs/reference/contract.md"), linesOf(sectionOf(readme, "Contract"), "README.md"))
  for (const heading of ["## For", "## Not for", "## Publishes", "## Consumes", "## Run by"]) {
    assert.ok(page.includes(`${heading}\n`), `docs/reference/contract.md has no ${heading} section`)
  }
})
