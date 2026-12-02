# evals

[![ci](https://github.com/we-the-rebel-alliance/evals/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/evals/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-MkDocs%20Material-blue)](https://we-the-rebel-alliance.github.io/evals/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/evals)](https://github.com/we-the-rebel-alliance/evals/releases)
[![licence: MIT](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)

Deterministic evals for OpenCode skills, tools and plugins: one case format, one trace schema, code-decided
verdicts, and a ledger that refuses to compare two runs that are not comparable. It is for the people who build
and release OpenCode skills, tools and plugins, and for anyone reviewing the evidence behind them. Unofficial;
not affiliated with OpenCode or Anomaly.

## What it does

- Write a case once in Markdown and compile it to strict JSON, so a broken case never reaches a run.
- Run each case and trial against a real model in its own container, with the recording kept in a private store
  outside the repository.
- Turn a recording into a trace that keeps the structure of what happened and nothing private.
- Grade every item in code from the trace, the answer and the files the run wrote; a clause that cannot be settled
  is `BLOCKED`, never a pass.
- Compare two batches only when they differ in the one axis under test, with the cost, provenance and caps in the
  ledger.
- Keep a pack for each plugin and check it against the plugin's own release.

## Highlights

- **One case format, one trace schema.** The same case grammar and `oc-trace/1` across plugins, so a new plugin
  needs a pack and a corpus, not a new harness.
- **Code-decided verdicts.** Items are settled by clauses over calls, arguments, text, files and state. A person
  labels only the advisory items.
- **Five tiers.** T0 static checks, T1 host behaviour with no model, T2 re-grading of recordings, T3 live smoke
  tests and T4 distributions.
- **Isolation by default.** Every run is confined in a container with its own filesystem view, its own network and
  an egress proxy that allows HTTPS to the model provider's hosts only.
- **Caps before launch.** Run caps and a dollar budget are reserved under one lock before anything starts, and a
  batch that does not fit does not run.
- **A private store.** Recordings, traces, verdicts, scorecards, labels and holdouts live outside the repository,
  and the privacy scan checks the tree and the history the event judges before anything is shared.
- **Deterministic by default.** The test suite needs no model, no network and no vendor API.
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
| Guides | [Running live evals](docs/guides/running.md), [Troubleshooting](docs/guides/troubleshooting.md) |
| Reference | [CLI](docs/reference/cli.md), [Tiers](docs/reference/tiers.md), [Charts corpus](docs/reference/charts.md), [History pack](docs/reference/history.md) |
| Development | [Architecture](docs/development/architecture.md), [CI and the gate](docs/development/ci.md), [Testing](docs/development/testing.md), [Release](docs/development/release.md) |

## Development

```sh
npm test
npm run test:profile
node bin/evals selftest
node bin/evals compile --all --check
node bin/evals pack
node bin/evals privacy --scan
python3 -m venv .venv && .venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

CI runs these in a `test` job, a `privacy` job and a `docs` job, and the required `ci` check needs all three. See
[CONTRIBUTING.md](CONTRIBUTING.md) for the tests and the rules.

## Release

A release is a `v<version>` tag on a `master` commit. `release.yml` checks that the tag names the package's version
and that its commit is on `master`, runs the deterministic checks, packs the tarball with `SHA256SUMS`, and creates a
draft GitHub Release. The owner checks the checksums and publishes the draft. Nothing is published to npm.

## Licence

MIT. See [LICENSE](LICENSE).
