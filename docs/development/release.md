# Release

A release is a `v<version>` tag on a `master` commit, plus a draft GitHub Release built by `release.yml`. Nothing is
published to npm. To cut one:

1. In a pull request, set the version in `package.json` and `src/version.mjs` to `x.y.z`, and merge it once CI on the
   pull request passed. Wait for CI on `master`.
2. Create and push the tag `v<version>` on that `master` commit.
3. `release.yml` checks that the tag names the package's version and that its commit is on `master`, runs the
   deterministic checks, packs the tarball, writes `SHA256SUMS`, verifies it, and creates a draft Release with the
   tarball and the checksums. The owner checks `SHA256SUMS` and publishes the draft.
4. A test tag `v<version>-test.<n>` builds the same draft and is never published. Delete the draft and the test tag
   after the proof.

Only the owner publishes a release. The draft and the published Release appear on the
[Releases](https://github.com/we-the-rebel-alliance/evals/releases) page.
