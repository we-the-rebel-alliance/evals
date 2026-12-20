# Installation

evals runs on Node 22 or later, on macOS or Linux. The static, case, grading, policy and label tiers need nothing
else.

For the T1 tier, configure one stock OpenCode binary per version you test (`2.6.4` primary target, `2.5.1` temporary floor; test range
`>=2.5.1 <2.7.0`) and `bun` for the fake MCP server. They are configured, never assumed: see [Configuration](configuration.md).

For `evals run`, install Docker 28 or later and make it usable by your user. Every run is confined in a container,
and the sandbox image is built once with `evals isolation build`. Read
[Running live evals](../guides/running.md#running-live-evals-safely) before the first live batch.

## From a GitHub Release

evals is not on npm. Install it from a GitHub Release tag:

```sh
npm install --save-dev github:we-the-rebel-alliance/evals#v0.0.0
```

Use the latest Release's tag in place of `v0.0.0`. The [Releases](https://github.com/we-the-rebel-alliance/evals/releases)
page lists them.

The installed package carries the harness, the packs, the cost map and the sandbox's Dockerfile. It does not carry
the repository's case corpora (`cases/`, `live/`), its worlds or its tests. To compile, run or grade those corpora,
use a checkout.

## From a checkout

```sh
git clone https://github.com/we-the-rebel-alliance/evals.git
cd evals
node bin/evals selftest
```

## Uninstall

```sh
npm uninstall @we-the-rebel-alliance/evals
```

This removes the GitHub install by its package name. Nothing is fetched from npm. The private store is yours to
delete: it is outside the repository.
