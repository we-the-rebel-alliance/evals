# evals

<!-- header:start -->
<!-- header:meta {"title":"evals","tagline_1":"Deterministic evals for OpenCode skills, tools and plugins.","tagline_2":"Checklists over traces, cost per task and a promotion policy.","strip":"oc-trace/1 \u00b7 code-decided \u00b7 container isolation \u00b7 T0 to T4","licence":"MIT","lang":"JavaScript","has_release":true} -->

<div align="center">

[![ci](https://github.com/we-the-rebel-alliance/evals/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/evals/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-mkdocs%20material-blue.svg)](https://we-the-rebel-alliance.github.io/evals/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/evals?include_prereleases&label=release&logo=github)](https://github.com/we-the-rebel-alliance/evals/releases)
[![licence](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)
[![runtime](https://img.shields.io/badge/runtime-JavaScript-orange.svg)](#development)

</div>

```text
                 _
  _____   ____ _| |___
 / _ \ \ / / _` | / __|
|  __/\ V / (_| | \__ \
 \___| \_/ \__,_|_|___/

   Deterministic evals for OpenCode skills, tools and plugins.
   Checklists over traces, cost per task and a promotion policy.
```

<div align="center">

**Deterministic evals for OpenCode skills, tools and plugins. Checklists over traces, cost per task and a promotion policy.**
oc-trace/1 · code-decided · container isolation · T0 to T4

[Docs](https://we-the-rebel-alliance.github.io/evals/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/evals/security/policy)

</div>

<!-- header:end -->

Deterministic evals for OpenCode skills, tools and plugins: one case format, one trace schema, code-decided
verdicts, and a ledger that refuses to compare two runs that are not comparable. It is for the people who build
and release OpenCode skills, tools and plugins, and for anyone reviewing the evidence behind them. Unofficial;
not affiliated with OpenCode or Anomaly.

## What it does

- Write a case once in Markdown and compile it to strict JSON, so a broken case never reaches a run.
- Exercise the beta controls offline with frozen scripted inputs. The host closes inherited runner
  pipes before starting the helper and provider. Live beta
  inference stays disabled. See [Offline beta containment](docs/guides/running.md#offline-beta-containment).
- Run each case and trial against a real model in its own container, with the recording kept in a private store
  outside the repository.
- Turn a recording into a trace that keeps the structure of what happened and nothing private.
- Grade every item in code from the trace, the answer and the files the run wrote; a clause that cannot be settled
  is `BLOCKED`, never a pass. A case needs a complete set of trials to pass the batch grade.
- Compare two batches only when they differ in the one axis under test, with the cost, provenance and caps in the
  ledger.
- Keep a pack for each plugin and check it against the plugin's own release.

## Contract

- **For:** the people who build and release OpenCode skills, tools and plugins, and anyone reviewing the evidence
  behind them: one case format, one trace schema, code-decided verdicts, and a ledger that refuses to compare runs
  that are not comparable.
- **Not for:** the plugins, skills and tools it evaluates, or the models it calls. Each plugin's own repository holds
  its code, its release and its checks, and [principles](https://github.com/we-the-rebel-alliance/principles) holds
  the rules and decisions the tiers cite.
- **Publishes:** on a `v<package.json version>` tag, a GitHub Release carrying the npm tarball
  `we-the-rebel-alliance-evals-<version>.tgz` (the `evals` CLI and its `bin/`), `SHA256SUMS` over each file's bare name, and the CycloneDX
  1.5 SBOM `evals.sbom.cdx.json`. It publishes no npm package and no container image.
- **Consumes:** no package from another repository of the organisation at runtime; its scripts use Node's standard
  library only. A pack records the plugin release it is derived from and checks it against that release's published
  tarball, pinned by version and commit. Its GitHub Actions are pinned by commit.
- **Run by:** nothing: `deploy` does not run it. A consumer installs the tag with
  `npm install --save-dev github:we-the-rebel-alliance/evals#<tag>` or runs `bin/evals` from the tarball, and the
  packs feed the plugins' own CI and the factory's runs.

## Highlights

- **One case format, one trace schema.** The same case grammar and `oc-trace/1` across plugins, so a new plugin
  needs a pack and a corpus, not a new harness.
- **Code-decided verdicts.** Items are settled by clauses over calls, arguments, text, files and state. A person
  labels only the advisory items.
- **Five tiers.** T0 static checks, T1 host behaviour with no model (baseline: OpenCode `2.6.4`, floor `2.5.1`), T2 re-grading of recordings, T3 live smoke
  tests and T4 distributions.
- **Isolation by default.** Every run is confined in a container with its own filesystem view, its own network and
  an egress proxy that allows HTTPS to the model provider's hosts only.
- **Caps before launch.** Run caps and a dollar budget are reserved under one lock before anything starts, and a
  batch that does not fit does not run.
- **A private store.** Recordings, traces, verdicts, scorecards, labels and holdouts live outside the repository,
  and the privacy scan checks the tree and the history the event judges before anything is shared.
- **Deterministic by default.** The test suite needs no model, no network and no vendor API. The offline
  `evals-beta-score` entry scores a frozen schedule manifest from two local JSON files with no store access.
- **Packs from releases.** A pack is derived from a plugin's own `jelly` declaration and checked against its
  published release.

## 30-second start

```sh
npm install --save-dev github:we-the-rebel-alliance/evals#v0.0.0
npx evals selftest
```

Use the latest Release's tag in place of `v0.0.0`. From a checkout, run `node bin/evals selftest` instead. The
[quick start](docs/getting-started/quickstart.md) covers compiling a case set, building the sandbox image and the
first live batch.

## Documentation

| Section | Pages |
| --- | --- |
| Getting started | [Installation](docs/getting-started/installation.md), [Quick start](docs/getting-started/quickstart.md), [Configuration](docs/getting-started/configuration.md) |
| Guides | [Running live evals](docs/guides/running.md), [Offline beta containment](docs/guides/running.md#offline-beta-containment), [Troubleshooting](docs/guides/troubleshooting.md) |
| Reference | [Contract](docs/reference/contract.md), [CLI](docs/reference/cli.md), [Tiers](docs/reference/tiers.md), [Schedule scoring](docs/reference/scoring.md), [Host scenarios](docs/reference/host-scenarios.md), [Charts corpus](docs/reference/charts.md), [History pack](docs/reference/history.md) |
| Development | [Architecture](docs/development/architecture.md), [CI and the gate](docs/development/ci.md), [Testing](docs/development/testing.md), [Release](docs/development/release.md) |

## Development

```sh
npm test
npm run test:profile
node bin/evals selftest
node bin/evals compile --all --check
node bin/evals pack
node bin/evals privacy --scan
node bin/evals-beta-score --schedule fixtures/beta/score/example/schedule.json --results fixtures/beta/score/example/results.json
python3 -m venv .venv && .venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

CI runs these in a `test` job, a `privacy` job and a `docs` job, lints the workflows in an `actionlint` job, and the
required `ci` check needs all four. See
[CONTRIBUTING.md](CONTRIBUTING.md) for the tests and the rules.

## Release

A release is a `v<version>` tag on a `master` commit. `release.yml` checks that the tag names the package's version
and that its commit is on `master`, runs the deterministic checks, packs the tarball and the CycloneDX SBOM, writes
`SHA256SUMS` over their bare names, verifies it, and publishes the GitHub Release when the run is green. Beta tags
`v<version>-beta` (or `v<version>-beta.<n>`) and test tags `v<version>-test.<n>` publish the same files as GitHub
prereleases that are not marked latest. Only the owner pushes a tag, and nothing is published to npm.

## Licence

MIT. See [LICENSE](LICENSE).
