# Contract

What this repository is for, where its concerns end, and how it reaches people. The README has the same five
lines in short.

## For

The people who build and release OpenCode skills, tools and plugins, and anyone reviewing the evidence behind them.
It gives one case format, one trace schema, code-decided verdicts, five tiers of evidence, and a ledger that refuses
to compare two runs that are not comparable.

## Not for

The plugins, skills and tools it evaluates, or the models it calls:

- Each plugin's own repository holds its code, its release, its tests and its checks.
- [principles](https://github.com/we-the-rebel-alliance/principles) holds the rules and decisions the tiers cite.
- The private store outside this repository holds recordings, traces, verdicts, scorecards, labels and holdouts; this
  repository holds the case grammar, the code that grades it and the packs derived from plugins' releases.

`evals` does not run a model of its own, host an account or publish a plugin.

## Publishes

On a `v<package.json version>` tag, `release.yml` builds and publishes one GitHub Release:

| Asset | What it is | Version |
| --- | --- | --- |
| `we-the-rebel-alliance-evals-<version>.tgz` | The npm pack of this package: `bin/`, `src/`, `packs/`, `cost/`, `docker/` and `CHANGELOG.md` | the tag, `v<version>` |
| `SHA256SUMS` | Each file's bare name and SHA-256, checked with `sha256sum -c SHA256SUMS` | none |
| `evals.sbom.cdx.json` | The CycloneDX bill of materials of the package and its shipped graph | CycloneDX 1.5 |

The workflow checks that the tag names `package.json`'s version and that its commit is on `master`, runs the
deterministic checks, verifies the files against `SHA256SUMS`, and publishes the Release when the run is green. A
test tag `v<version>-test.<n>` publishes a prerelease. An existing Release is never rewritten. It publishes no npm
registry package and no container image.

## Consumes

No package from another repository of the organisation at runtime. Its scripts use Node's standard library only,
and it has no runtime dependencies to install.

A pack records the plugin release it is derived from, and `evals pack` checks it against that release's published
tarball, pinned by version and commit. The four tiers that need a model, a plugin checkout or a vendor API read them
from environment variables (`EVALS_PLUGIN_ROOT`, `EVALS_SDK_DIR`, `EVALS_STORE` and the rest), never from a package
of this repository. Its GitHub Actions are pinned by commit, and its docs packages by `==` in
`docs/requirements.txt`.

## Run by

Nothing: `deploy` does not run it, and no product pins it as a service.

A consumer installs the tag with `npm install --save-dev github:we-the-rebel-alliance/evals#<tag>`, or runs
`bin/evals` from the tarball, and uses the packs in the plugins' own CI and the factory's runs. The owner pushes the
tag; the workflow publishes the Release.

## Where the line holds

- `package.json` names `@we-the-rebel-alliance/evals`, is private, and names no package from another repository of the
  organisation as a runtime dependency.
- `release.yml` is the only workflow that creates a Release, and it runs only on a `v*` tag.
- No page or script imports code from another repository; a pack reads a plugin's published release, never its
  source tree.
