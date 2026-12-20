# CI and the gate

## The gate

`evals check --plugin <id>` runs, in order:

1. **T0:** the static checks that need nothing but a checkout.
2. **T-G:** the gold cases, which test the graders.
3. **T1:** every check the configuration makes runnable: the in-process host always; the stock binary when
   `OPENCODE_BIN_<version>` is set; the shaper case when the plugin's fake is configured.

It exits **0** when everything it ran passed (or was reported `unsupported` for a missing dependency) and
**non-zero** on a blocker: a T0 error-severity failure, a gold case that does not reproduce its known
verdict, or a T1 check that fails.

A check that cannot run is `unsupported`, never a pass. That is why the gate is safe on a machine without
a stock binary: it runs less, and says so.

## A plugin's own `npm run check`

Each plugin's `scripts/check.mjs` already runs its stages under the family's slot. Add one stage at the end:

```js
// scripts/check.mjs: the last stage
{
  name: "evals",
  run: () =>
    run("node", ["../evals/bin/evals", "check", "--plugin", "x"], {
      env: {
        // The directory that holds your plugin checkouts, e.g. $HOME. CI sets neither, and the checks that
        // need a checkout report `unsupported` instead of guessing a path.
        EVALS_PLUGIN_ROOT: process.env.EVALS_PLUGIN_ROOT,
        EVALS_SDK_DIR: process.env.EVALS_SDK_DIR,
        EVALS_STORE: process.env.EVALS_STORE,
      },
    }),
}
```

Run it through the machine-wide slot like the host and pack stages, because T1 starts a server:
`bash "$EVALS_WITH_SLOT" node ../evals/bin/evals check --plugin x`.

## GitHub Actions

`.github/workflows/ci.yml` runs five jobs, all on the organisation's public `boxd-public` runner. It runs on a pull
request, on a push to `master` and on a merge group GitHub's Merge Queue makes:

- **test**: `node --test test/*.test.mjs` on Node 22, plus `evals selftest`, `evals compile --all --check` and
  `evals pack`, which fails when a committed case JSON is not what its markdown compiles to.
- **privacy**: `scripts/privacy-refs.sh` keeps the ref the event judges (the master's ruling on #42, D1100): a pull
  request reads its own commits and its tree, and a push reads the default branch. Then `evals privacy --scan` runs.
- **docs**: `mkdocs build --strict` over this site.
- **actionlint**: installs actionlint 1.7.12 against the SHA-256 in its release notes and lints every workflow, with
  our runners' labels declared in `.github/actionlint.yaml`.
- **ci**: the one required check. It needs `test`, `privacy`, `docs` and `actionlint`, runs with `if: always()`, and
  fails unless all four succeeded.

`evals pack` verifies the committed snapshots in `packs/` (27 plugin packs and the host-scenario `agent` pack): schema, digest, counts, the family's
invariants and the scripted cases. It does not need a plugin checkout, which is why a plugin that is not on GitHub
is still covered. On a machine with checkouts the same command reports drift between a
plugin's live `jelly` declaration and its snapshot; `evals pack --sync` refreshes a snapshot after review.

The jobs are deterministic and need no secrets. The T1 tier is not in CI: it needs a stock binary, which is a
machine-level asset. Run it on the machine that has one, or add a job that downloads it and sets
`OPENCODE_BIN_2_6_4` and (for the compatibility floor) `OPENCODE_BIN_2_5_1`. The host matrix is `2.6.4` primary
with `2.5.1` floor, range `>=2.5.1 <2.7.0`, matching plugin-contract v0.9.0.

`.github/workflows/release.yml` runs on a `v*` tag, on `boxd-public`. It checks that the tag names `package.json`'s
version on `master`, runs the same deterministic checks, packs the tarball and the CycloneDX SBOM, writes
`SHA256SUMS` over their bare names, verifies it, and publishes the GitHub Release when the run is green. A test tag
`v<version>-test.<n>` publishes the same files as a prerelease. Only the owner pushes a tag.

## Before the first publish

```sh
evals privacy --scan          # tree and history must both be clean
evals privacy --scan --history-only
git rev-list --all | wc -l    # what will be published
```

If the history ever held a trace, a recording or a path from the private store, the scan fails and names
the commit. Rewriting the history is the only fix: a squashed commit still carries its blobs.
