// The guard release.yml runs before it builds anything: the tag names this package's version, and its commit is
// on the default branch, whose ruleset requires the pull request and the `ci` check. A beta tag
// `v<version>-beta` or `-beta.<n>` names the same version and publishes a prerelease that is not latest. A test tag
// `v<version>-test.<n>` names the same version and publishes a prerelease too.
//
//   node scripts/release-tag.mjs --tag v<version>[-beta[.<n>]|-test.<n>] --branch origin/<default branch>

import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

const TAG = /^v(\d+\.\d+\.\d+)(?:-(?:test\.\d+|beta(?:\.\d+)?))?$/

/** The version a tag names, without the `v` and without a prerelease suffix. */
export function tagVersion(tag) {
  return TAG.exec(tag)?.[1]
}

/** Whether the tag is a test tag. */
export function isTestTag(tag) {
  return /^v\d+\.\d+\.\d+-test\.\d+$/.test(tag)
}

/** Whether the tag is a beta prerelease tag, `v<version>-beta` or `v<version>-beta.<n>`. */
export function isBetaTag(tag) {
  return /^v\d+\.\d+\.\d+-beta(?:\.\d+)?$/.test(tag)
}

/**
 * What stops this tag being released. `onBranch` is the answer git gives, so the check is the same in a test as in
 * the workflow.
 */
export function tagProblems({ tag, version, branch, onBranch }) {
  const problems = []
  const match = TAG.exec(tag)
  if (!match) problems.push(`tag ${tag} is not v<version>, v<version>-beta or v<version>-test.<n>`)
  else if (match[1] !== version) problems.push(`tag ${tag} names ${match[1]}, not the package's ${version}`)
  if (!onBranch) problems.push(`tag ${tag} is not on ${branch}`)
  return problems
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim()

/** Whether `commit` is an ancestor of `branch`, which a missing branch answers as false. */
function ancestor(commit, branch) {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", commit, branch], { stdio: "ignore" })
    return true
  } catch {
    return false
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = (name) => {
    const at = process.argv.indexOf(name)
    return at === -1 ? undefined : process.argv[at + 1]
  }
  const tag = arg("--tag")
  const branch = arg("--branch")
  if (tag === undefined || branch === undefined) {
    console.error("usage: node scripts/release-tag.mjs --tag v<version>[-beta[.<n>]|-test.<n>] --branch origin/<default branch>")
    process.exit(2)
  }
  let commit
  try {
    commit = git("rev-list", "-n", "1", tag)
  } catch {
    console.error(`tag ${tag} is not in this checkout`)
    process.exit(1)
  }
  const version = JSON.parse(readFileSync("package.json", "utf8")).version
  const problems = tagProblems({ tag, version, branch, onBranch: ancestor(commit, branch) })
  if (problems.length > 0) {
    console.error(problems.join("\n"))
    process.exit(1)
  }
  process.stdout.write(`${tagVersion(tag)}\n`)
}
