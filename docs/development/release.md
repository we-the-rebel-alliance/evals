# Release

A release is a `v<version>` tag on a `master` commit, plus the GitHub Release `release.yml` publishes when the run
is green. A beta tag `v<version>-beta` (or `v<version>-beta.<n>`) is a semver prerelease: it publishes the same
files as a GitHub prerelease and is never marked latest. Nothing is published to npm. To cut one:

1. In a pull request, set the version in `package.json` and `src/version.mjs` to `x.y.z`, and merge it once CI on the
   pull request passed. Wait for CI on `master`.
2. Create and push the tag `v<version>` on that `master` commit.
3. `release.yml` checks that the tag names the package's version and that its commit is on `master`, runs the
   deterministic checks, packs the tarball and the CycloneDX SBOM `evals.sbom.cdx.json`, writes `SHA256SUMS` over
   their bare names, verifies it, and publishes the Release with the three files. An existing Release is never
   rewritten.
4. A beta tag `v<version>-beta` or `v<version>-beta.<n>` publishes the same files as a GitHub prerelease with
   `--latest=false`; the lockstep beta line uses these tags (`v0.0.0-beta`, `v0.0.1-beta`, ...).
5. A test tag `v<version>-test.<n>` publishes the same files as a prerelease too, also not marked latest. Delete the
   test tag after the proof.

Only the owner pushes a tag. The Release appears on the
[Releases](https://github.com/we-the-rebel-alliance/evals/releases) page.
