// The repository reads as how-we-work/repository-style.md says: the README's sections in order, no legacy
// words, an MkDocs site at the repository's own addresses, and one required `ci` check that needs the docs build.
import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = join(import.meta.dirname, "..")
const read = (path) => (existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), "utf8") : "")
const walk = (dir) =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })

const pages = [
  "README.md",
  "AGENTS.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  ...walk("docs").filter((path) => path.endsWith(".md")),
]

// As the standard reads a page: fenced code, comments and inline code are identifiers, not prose.
const prose = (text) =>
  text
    .replace(/(```|~~~)[\s\S]*?\1/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/`[^`\n]*`/g, "")

const LEGACY = [
  [/(?<!@)\bjoe-broadhead\/(?:opencode-[a-z0-9-]+|messaging|heyjelly-deploy|[a-z0-9-]+-plugin)\b/, "an old repository path"],
  [/(?<![\w/@])opencode-mem(?:ory)?\b/, "opencode-mem"],
  [/@joe-broadhead\/[a-z0-9-]+/, "a package name outside code"],
  [/\bhey[- ]?jelly\b/i, "HeyJelly"],
  [/\bJelly\b/, "Jelly, capitalised"],
  [/\bParley\b/, "Parley"],
  [/\bMneme\b/, "Mneme"],
  [/\btoqan artifacts\b/i, "toqan artifacts"],
  [/\b(?:split from|formerly|moved from|renamed from)\b/i, "history"],
]

const SECTIONS = ["What it does", "Contract", "Highlights", "30-second start", "Documentation", "Development", "Release", "Licence"]

test("the README is the product's page: its name, the standard's sections in order, and no old address", () => {
  const readme = read("README.md")
  const title = readme.match(/^#\s+(.+)$/m)
  assert.equal(title?.[1].trim(), "evals")
  const heads = [...prose(readme).matchAll(/^##\s+(.+)$/gm)].map((match) => match[1].trim())
  const found = heads.flatMap((head) =>
    SECTIONS.flatMap((section, index) => (head.startsWith(section) ? [[index, section]] : [])),
  )
  assert.deepEqual(found.map(([, name]) => name), SECTIONS)
  for (let i = 1; i < found.length; i++) {
    assert.ok(found[i][0] > found[i - 1][0], `## ${found[i][1]} comes after ## ${found[i - 1][1]}`)
  }
  assert.doesNotMatch(readme, /joe-broadhead\/opencode-evals/, "the README still names the old repository")
})

test("the contract is five labelled lines in the README and the full page in the Reference nav", () => {
  const readme = read("README.md")
  const section = readme.match(/^## Contract\n([\s\S]*?)(?=^## )/m)?.[1] ?? ""
  for (const label of ["For", "Not for", "Publishes", "Consumes", "Run by"]) {
    const line = section.split("\n").find((one) => one.startsWith(`- **${label}:** `))
    assert.ok(line, `the README's contract has no ${label} line`)
    assert.ok(line.slice(`- **${label}:** `.length).trim(), `the ${label} line says nothing`)
  }
  const page = read("docs/reference/contract.md")
  for (const label of ["For", "Not for", "Publishes", "Consumes", "Run by"]) {
    assert.match(page, new RegExp(`^## ${label}$`, "m"))
  }
  assert.ok(read("mkdocs.yml").includes("- Contract: reference/contract.md"), "the Contract page is not in the nav")
})

test("every page a person reads names no legacy word", () => {
  const findings = []
  for (const page of pages) {
    const lines = prose(read(page)).split("\n")
    for (const [pattern, what] of LEGACY) {
      const hit = lines.findIndex((line) => pattern.test(line))
      if (hit >= 0) findings.push(`${page}: ${what} at prose line ${hit + 1}`)
    }
  }
  assert.deepEqual(findings, [])
  assert.ok(existsSync(join(ROOT, "AGENTS.md")), "AGENTS.md is missing")
})

test("the MkDocs site carries the repository's own addresses and the standard's nav", () => {
  const config = read("mkdocs.yml")
  assert.match(config, /^site_name:\s*evals$/m)
  assert.match(config, /^site_url:\s*https:\/\/we-the-rebel-alliance\.github\.io\/evals\/$/m)
  assert.match(config, /^repo_url:\s*https:\/\/github\.com\/we-the-rebel-alliance\/evals$/m)
  assert.match(config, /^repo_name:\s*evals$/m)
  assert.match(config, /^edit_uri:\s*edit\/master\/docs\/$/m)
  assert.match(config, /name:\s*material/)
  const nav = [...(config.split(/^nav:\s*$/m)[1] ?? "").split("\n").map((line) => line.match(/^  - ([^:]+):/)).filter(Boolean)].map((match) => match[1].trim())
  assert.deepEqual(nav, ["Home", "Getting started", "Guides", "Reference", "Development"])
  for (const section of ["getting-started", "guides", "reference", "development"]) {
    assert.ok(existsSync(join(ROOT, "docs", section)), `docs/${section} is missing`)
  }
  assert.ok(existsSync(join(ROOT, "docs/index.md")))
  const requirements = read("docs/requirements.txt")
    .split("\n")
    .filter((line) => line.trim() && !line.startsWith("#"))
  assert.deepEqual(requirements, [
    "mkdocs==1.6.1",
    "mkdocs-material==9.7.7",
    "mkdocs-minify-plugin==0.8.0",
    "pymdown-extensions==11.0",
  ])
})

const workflow = (name) => read(`.github/workflows/${name}`)

test("CI runs on our public runners, builds the site, and one `ci` check needs every job", () => {
  const ci = workflow("ci.yml")
  const docs = ci.slice(ci.search(/^\s{2}docs:\s*$/m), ci.search(/^\s{2}ci:\s*$/m))
  assert.match(docs, /runs-on:\s*boxd-public/)
  assert.match(docs, /mkdocs build --strict/)
  const aggregate = ci.slice(ci.search(/^\s{2}ci:\s*$/m))
  assert.match(aggregate, /if:\s*always\(\)/)
  assert.match(aggregate, /needs:\s*\[test, privacy, docs, actionlint\]/)
  for (const name of ["ci.yml", "docs.yml", "release.yml"]) {
    assert.doesNotMatch(workflow(name), /runs-on:\s*ubuntu-/, `${name} uses a GitHub-hosted runner`)
  }
})

test("the privacy job keeps the ref the event judges", () => {
  const ci = workflow("ci.yml")
  const privacy = ci.slice(ci.search(/^\s{2}privacy:\s*$/m), ci.search(/^\s{2}docs:\s*$/m))
  assert.match(privacy, /scripts\/privacy-refs\.sh/)
  assert.match(privacy, /GITHUB_EVENT_NAME/)
  assert.match(privacy, /DEFAULT_BRANCH/)
})

test("the docs workflow publishes only a push to the default branch", () => {
  const docs = workflow("docs.yml")
  assert.match(docs, /actions\/deploy-pages@/)
  assert.match(docs, /^\s{2}deploy:\s*$/m)
  assert.match(docs, /if:\s*github\.event_name == 'push' && github\.ref == 'refs\/heads\/master'/)
})
