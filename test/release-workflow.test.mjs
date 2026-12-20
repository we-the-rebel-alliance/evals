// The repository's release line and the CI that gates it: the neutral package, every job on our runner, one
// required `ci` check, and a release built from a tag with its tarball and checksums.
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { execFileSync, spawnSync } from "node:child_process"
import { isBetaTag, isTestTag, tagProblems, tagVersion } from "../scripts/release-tag.mjs"

const ROOT = join(import.meta.dirname, "..")
const read = (path) => readFileSync(join(ROOT, path), "utf8")

const jobsOf = (workflow) => {
  const block = workflow.split(/\njobs:\n/)[1]
  assert.ok(block, "the workflow has jobs")
  return [...block.matchAll(/^ {2}([a-z][a-z0-9-]*):$/gm)].map((match) => match[1])
}

const runnersOf = (workflow) => [...workflow.matchAll(/^\s+runs-on:\s*(\S+)\s*$/gm)].map((match) => match[1])

test("the package is the organisation's evals at 0.0.0, and the docs name no old package", () => {
  const pkg = JSON.parse(read("package.json"))
  assert.equal(pkg.name, "@we-the-rebel-alliance/evals")
  assert.equal(pkg.version, "0.0.0")
  assert.match(read("src/version.mjs"), /export const VERSION = "0\.0\.0"/)
  const pages = ["README.md", "CONTRIBUTING.md", ...readdirSync(join(ROOT, "docs")).filter((file) => file.endsWith(".md")).map((file) => `docs/${file}`)]
  for (const page of pages) assert.doesNotMatch(read(page), /joe-broadhead|opencode-evals/, page)
})

test("a release tag names the version, beta and test tags are accepted, and any other tag is refused", () => {
  const ok = { version: "0.0.0", branch: "origin/master", onBranch: true }
  assert.deepEqual(tagProblems({ tag: "v0.0.0", ...ok }), [])
  assert.deepEqual(tagProblems({ tag: "v0.0.0-test.1", ...ok }), [])
  assert.deepEqual(tagProblems({ tag: "v0.0.0-beta", ...ok }), [])
  assert.deepEqual(tagProblems({ tag: "v0.0.0-beta.1", ...ok }), [])
  assert.equal(tagVersion("v0.0.0-test.1"), "0.0.0")
  assert.equal(tagVersion("v0.0.0-beta"), "0.0.0")
  assert.equal(tagVersion("v0.0.0-beta.1"), "0.0.0")
  assert.equal(isTestTag("v0.0.0-test.1"), true)
  assert.equal(isTestTag("v0.0.0-beta"), false)
  assert.equal(isBetaTag("v0.0.0-beta"), true)
  assert.equal(isBetaTag("v0.0.0-beta.1"), true)
  assert.equal(isBetaTag("v0.0.0"), false)
  assert.match(tagProblems({ tag: "v0.1.0", ...ok }).join("\n"), /names 0\.1\.0, not the package's 0\.0\.0/)
  assert.match(tagProblems({ tag: "v0.0.0-rc.1", ...ok }).join("\n"), /is not v<version>, v<version>-beta or v<version>-test\.<n>/)
  assert.match(tagProblems({ tag: "v0.0.0", ...ok, onBranch: false }).join("\n"), /is not on origin\/master/)
})

test("the release guard runs on a master tag and refuses a tag from another branch", () => {
  const root = mkdtempSync(join(tmpdir(), "evals-release-tag-"))
  try {
    const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
    const script = join(ROOT, "scripts", "release-tag.mjs")
    const run = (...args) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: "utf8" })
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "@we-the-rebel-alliance/evals", version: "0.0.0" }))
    git("init", "-q", "-b", "master")
    git("add", "-A")
    git("commit", "-q", "-m", "release")
    git("tag", "v0.0.0")
    git("tag", "-a", "v0.0.0-beta", "-m", "v0.0.0-beta")
    git("tag", "v0.1.0")
    git("tag", "v0.0.0-rc.1")

    const released = run("--tag", "v0.0.0", "--branch", "master")
    assert.equal(released.status, 0, released.stderr)
    assert.equal(released.stdout.trim(), "0.0.0")
    const beta = run("--tag", "v0.0.0-beta", "--branch", "master")
    assert.equal(beta.status, 0, beta.stderr)
    assert.equal(beta.stdout.trim(), "0.0.0")
    const wrongVersion = run("--tag", "v0.1.0", "--branch", "master")
    assert.equal(wrongVersion.status, 1)
    assert.match(wrongVersion.stderr, /not the package's 0\.0\.0/)
    const wrongShape = run("--tag", "v0.0.0-rc.1", "--branch", "master")
    assert.equal(wrongShape.status, 1)
    assert.match(wrongShape.stderr, /is not v<version>, v<version>-beta or v<version>-test\.<n>/)

    git("switch", "-q", "-c", "lane")
    writeFileSync(join(root, "lane.txt"), "lane\n")
    git("add", "-A")
    git("commit", "-q", "-m", "lane")
    git("tag", "v0.0.0-test.1")
    const offMaster = run("--tag", "v0.0.0-test.1", "--branch", "master")
    assert.equal(offMaster.status, 1)
    assert.match(offMaster.stderr, /is not on master/)
    const onOwnBranch = run("--tag", "v0.0.0-test.1", "--branch", "lane")
    assert.equal(onOwnBranch.status, 0, onOwnBranch.stderr)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("every CI job runs on boxd-public, and ci needs each of them", () => {
  const ci = read(".github/workflows/ci.yml")
  assert.deepEqual(jobsOf(ci), ["test", "privacy", "docs", "actionlint", "repo-check", "ci"])
  assert.deepEqual(runnersOf(ci), Array(5).fill("boxd-public"))
  assert.doesNotMatch(ci, /\b(?:ubuntu|macos|windows)-|self-hosted/)
  assert.match(ci, /^ {2}merge_group:$/m)
  assert.match(ci, /^ {2}ci:\n(?:.*\n)*? {4}if: always\(\)$/m)
  assert.match(ci, /^ {4}needs: \[test, privacy, docs, actionlint, repo-check\]$/m)
})

test("the privacy scan keeps the ref its event judges, on both event shapes", () => {
  const root = mkdtempSync(join(tmpdir(), "evals-privacy-refs-"))
  try {
    const git = (...args) => execFileSync("git", ["-C", root, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
    const refs = () => git("for-each-ref", "--format=%(refname)", "refs/remotes").split("\n").filter(Boolean)
    const run = (event) => execFileSync("bash", [join(ROOT, "scripts", "privacy-refs.sh"), event, "master"], { cwd: root, encoding: "utf8" })
    const addRefs = () => {
      for (const ref of ["refs/remotes/origin/master", "refs/remotes/origin/wip/stand-down-2026-11-24/a", "refs/remotes/origin/feature", "refs/remotes/pull/40/merge"]) git("update-ref", ref, "HEAD")
    }

    git("init", "-q", "-b", "master")
    writeFileSync(join(root, "file.txt"), "x\n")
    git("add", "-A")
    git("commit", "-q", "-m", "base")
    addRefs()

    run("pull_request")
    assert.deepEqual(refs(), ["refs/remotes/pull/40/merge"], "a pull request keeps its own ref and drops every origin branch")

    addRefs()
    run("push")
    assert.deepEqual(refs(), ["refs/remotes/origin/master"], "a push keeps the default branch alone")
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("release.yml builds a tag's tarball, SBOM and bare-name SHA256SUMS, and publishes it", () => {
  const release = read(".github/workflows/release.yml")
  assert.deepEqual(jobsOf(release), ["release"])
  assert.deepEqual(runnersOf(release), ["boxd-public"])
  assert.doesNotMatch(release, /\b(?:ubuntu|macos|windows)-|self-hosted/)
  assert.match(release, /on:\n {2}push:\n {4}tags:\n {6}- "v\*"/)
  assert.doesNotMatch(release, /workflow_dispatch/)
  assert.match(release, /node scripts\/release-tag\.mjs --tag "\$TAG" --branch "origin\/\$DEFAULT_BRANCH"/)
  assert.match(release, /npm pack --pack-destination release/)
  assert.match(release, /npm sbom --sbom-format=cyclonedx > release\/evals\.sbom\.cdx\.json/)
  assert.match(release, /sha256sum -- \*\.tgz evals\.sbom\.cdx\.json > SHA256SUMS/)
  assert.match(release, /sha256sum -c SHA256SUMS/)
  assert.match(release, /gh release create "\$TAG"/)
  assert.match(release, /--verify-tag --title/)
  assert.doesNotMatch(release, /--draft/)
  assert.doesNotMatch(release, /--clobber/)
  assert.match(release, /\*-test\.\*\|\*-beta\|\*-beta\.\*\) args\+=\(--prerelease --latest=false\)/)
  assert.match(release, /--generate-notes\)/)
  assert.match(release, /"\$\{args\[@\]}"/)
})
