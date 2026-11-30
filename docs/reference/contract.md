# Contract

This page states the repository's contract in full. The README carries the same five lines in `## Contract`, after
[What it does](../../README.md#what-it-does).

- **For:** the people who measure OpenCode skills, tools and plugins, and the release operator who reads the result: one case format, one trace schema, code-decided verdicts and a ledger that refuses incomparable runs.
- **Not for:** the plugins themselves, their skills, tools or sign-in; each plugin's own repository (`<name>-plugin`) holds those, and OpenCode holds its host and SDK. It is not a hosted service and it publishes no results: the store stays outside the repository.
- **Publishes:** no release yet. Its `release` workflow cuts a `v<version>` tag and a GitHub Release from a green `master`, with the `CHANGELOG.md` section as the notes; the first will be `v0.1.0`. The package `@joe-broadhead/opencode-evals` at `0.1.0` is not on npm and is installed from a checkout until then. The formats it writes are `oc-case/1`, `oc-trace/1` and `oc-pack/1`; the pack sidecars carry `oc-inputs/2`, `oc-live/1`, `oc-registered/1`, `oc-plugin-rules/1`, `oc-reach/1` and `oc-mcp-catalog/1`.
- **Consumes:** the plugin releases it derives packs from, each pinned in `packs/<id>/pack.json` by `release.version`, `release.tag` and `release.commit`, with the pack's own SHA-256 `digest`; and, by version through configuration, the OpenCode SDK (`@opencode/sdk` and `@opencode/plugin`) and the stock hosts 2.2.3 to 2.2.6. A plugin checkout named by `EVALS_REPO_<ID>` or `EVALS_PLUGIN_ROOT` is read for its declaration, and its built code is loaded by T1.
- **Run by:** its own workflows: `ci` runs the tests, the selftest, the compile check and the pack check, and `release` is the workflow that cuts the tag and Release. The eval lanes run it from a checkout until the first Release tag exists. No deployment pins it.

## For

The repository is for the people who measure OpenCode skills, tools and plugins: the eval lanes that write cases and
read verdicts, the plugin maintainers who add the final check to their own `npm run check`, and the release operator
who reads a scorecard before a release. It holds one case format, one trace schema, code-decided verdicts and a ledger
that refuses to compare two runs that are not comparable.

## Not for

It is not the plugins. Their skills, tools, declarations and sign-in live in each plugin's own repository,
`<name>-plugin`; this repository holds a derived snapshot of each declaration and the cases that exercise it. It is
not OpenCode: the host, the SDK and the plugin API belong to OpenCode.

It is not a hosted service, and it publishes no results. Recordings, traces, verdicts, scorecards, labels and
holdouts live in the private store outside the repository. Nothing private is committed, and a trace reduces a
session's content to structure.

## Publishes

No tag and no Release has been cut yet. `release.yml` cuts a `v<version>` tag on a `master` commit that `ci` passed,
then a GitHub Release on that tag, with the matching dated section of `CHANGELOG.md` as its notes. The first will be
`v0.1.0`. No release assets are uploaded, and nothing is published to npm.

Until that tag exists, install from a checkout and run `node bin/evals <command>`. The package name
`@joe-broadhead/opencode-evals` at `0.1.0` and the release line belong to the release lead; this page states them as
they are.

The formats it writes carry their own versions:

| Format | What it is |
| --- | --- |
| `oc-case/1` | a compiled case: evidence-bound items, every clause parsed at compile time |
| `oc-trace/1` | a normalised trace: structure only, with text, handles and ids removed |
| `oc-pack/1` | a committed pack snapshot, with its own SHA-256 digest |

The pack sidecars carry `oc-inputs/2`, `oc-live/1`, `oc-registered/1`, `oc-plugin-rules/1`, `oc-reach/1` and
`oc-mcp-catalog/1`. The store also holds `oc-canaries/1` manifests, and the frozen legacy list is `oc-legacy/1`; both
stay outside the release.

## Consumes

It consumes the plugin releases it derives packs from. Each pack records the release it describes in
`packs/<id>/pack.json`:

- `release.version`, `release.tag` and `release.commit`, the commit the tag points at;
- its own `digest`, a SHA-256 over every claim in the snapshot except the digest itself;
- the declaration it derived from the tagged source, with the release's registered tools and rules in the sidecars.

It also consumes OpenCode by version, through configuration rather than a vendored copy: the SDK checkout that holds
`@opencode/sdk` and `@opencode/plugin`, and a stock host binary for each tested version, 2.2.3 to 2.2.6. No dependency
from either is committed to this repository.

A plugin checkout named by `EVALS_REPO_<ID>` or `EVALS_PLUGIN_ROOT` is read for its declaration, so a machine with
checkouts can report drift against the committed packs; its built code is loaded by T1. It is not imported into the
harness.

## Run by

Its own workflows run it:

- `ci` runs the Node tests, the profile suite, the selftest, the compile check and the pack check on every pull
  request and every push to `master`.
- `release` refuses a tag that is not on a `master` commit `ci` passed, waits for the release environment's reviewer,
  and then writes the tag and the GitHub Release. It runs no repository code.

The eval lanes run it from a checkout until the first Release tag exists. No deployment pins it, and no other
repository installs it as a released dependency today; a plugin repository that adds `evals check` as the last stage
of its own `npm run check` would become a consumer.


