# Testing and checks

The suite is deterministic: no model, no network and no vendor API. Runs and hosts are stand-ins.

```sh
npm test                    # node --test test/*.test.mjs
npm run test:profile        # the profile sign-in walk's own suite
node bin/evals selftest     # the gold cases that test the graders
node bin/evals compile --all --check
node bin/evals pack
node bin/evals privacy --scan
```

`evals compile --all --check` fails when a committed case JSON is not what its Markdown compiles to. `evals pack`
verifies the committed snapshots in `packs/`. `evals privacy --scan` reads the tree and the whole git history and
must be clean: this repository is public.

For a plugin checkout, run the gate:

```sh
node bin/evals check --plugin x
```

It exits non-zero on a blocker. A plugin's own `npm run check` can call it as a final stage; see
[CI and the gate](ci.md).

## Tests that need more than Node

A test that needs a stock binary, an SDK checkout or the private store reports `unsupported` until it is
configured. Set `EVALS_SDK_DIR`, `OPENCODE_BIN_<version>`, `EVALS_PLUGIN_ROOT`, `EVALS_STORE` and the rest as
[Configuration](../getting-started/configuration.md) describes. They are configured, never assumed.
