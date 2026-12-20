# AGENTS.md: evals

For agents working in this repository. Read it fully before changing anything. The repository follows the
organisation's [repository style](https://github.com/we-the-rebel-alliance/principles/blob/master/how-we-work/repository-style.md)
and [CI rules](https://github.com/we-the-rebel-alliance/principles/blob/master/how-we-work/ci.md); where this file is
silent, they decide.

## What this repository is

The harness that measures OpenCode skills, tools and plugins. A case says what must be observable, a run records
what happened, a trace keeps the structure of that recording and nothing private, the grader decides each item in
code, and the policy compares two batches only when they differ in the one axis under test. The corpus is committed;
the recordings, traces, verdicts, scorecards, labels and holdouts live in the private store outside the repository.

## Names

| Thing | Value |
|---|---|
| Product and repository | `evals` |
| CLI | `evals`, also run as `node bin/evals` from a checkout |
| Package | the private package in `package.json`; install from a GitHub Release tag |
| Evidence store | `$EVALS_STORE`, default `../private/store` |
| Docs site | `https://we-the-rebel-alliance.github.io/evals/` |

## Commands

| Command | Does |
|---|---|
| `npm test` | the deterministic suite: no model, no network, no vendor API |
| `npm run test:profile` | the profile sign-in walk's own suite |
| `node bin/evals selftest` | the gold cases that test the graders |
| `node bin/evals compile --all --check` | compiles every case set and fails on a change |
| `node bin/evals pack` | verifies the committed packs; `--sync` refreshes one |
| `node bin/evals privacy --scan` | the pre-publish gate over the tree and the whole git history |
| `node bin/evals check --plugin <id>` | T0, the gold cases and T1: the plugin gate |
| `.venv/bin/mkdocs build --strict` | builds the docs site; install `docs/requirements.txt` first |

## Layout

```
bin/evals                 the CLI entry point
src/                      compile, run, trace, grade, policy, report, pack and privacy code
cases/<plugin>/           Markdown cases and their compiled JSON (cases/agent/ are host scenarios)
packs/<plugin>/           the committed pack snapshot for each plugin, plus the host-scenario pack packs/agent/
fixtures/host/            hermetic host scenario fixtures (oc-host-scenario/1)
worlds/                   worlds a run can start from
fixtures/                 seeds and fixtures
docs/                     this site: getting started, guides, reference and development
test/                     the deterministic suite
mkdocs.yml                the MkDocs site, on the Material theme
```

## Rules

1. **Deterministic by default.** A test that needs a model, a vendor API or a network is not a test here.
2. **A clause that cannot be settled is `BLOCKED`**, never a pass and never a guess.
3. **A price without a source and a date is missing**, not invented.
4. **Nothing private in the tree or the history.** `evals privacy --scan` fails on a machine path, an email address,
   a real post link, a credential, or any path that belongs to the private store.
5. **Every number must be recomputable** from the stored inputs: `evals verify`.
6. **The case JSON is generated.** Edit the Markdown, then run `evals compile --plugin <id>`; never edit the JSON by
   hand.
7. **A pack is derived.** Change the plugin's declaration first, then `evals pack <id> --sync`, and review the diff.
8. **The docs are part of the change.** A command, a setting or a limit that a person reads changes the README and
   the page under `docs/` in the same pull request.
9. **No secrets anywhere**: not in code, cases, fixtures, docs, logs or status.
10. **British English, lowercase `jelly`**, no contractions and no em dashes in new prose.

## Docs

The site is MkDocs Material. `mkdocs.yml` carries the repository's own `site_url`, `repo_url` and `edit_uri`; the
`docs` job builds it with `mkdocs build --strict`, and the required `ci` check needs that job. Generated sections are
not used here: the pages are the source of truth, and a relative link that does not resolve fails the build.

<!-- org-baseline:start -->
## Organisation baseline

- **House style:** British English, short sentences, zero contractions and zero em or en dashes in prose.
- **Brand neutrality:** standalone platforms, services, plugins and contracts never name a client brand.
- **Pull requests:** branch from `master`, keep one concern per pull request and pass `ci` before merge.
- **No direct pushes or unapproved tags:** never push directly to `master` and never tag a release without approval.
- **Secrets:** never commit, log or print credentials, tokens or private keys.
- **Standards:** [repository-style.md](https://github.com/we-the-rebel-alliance/principles/blob/master/how-we-work/repository-style.md).
<!-- org-baseline:end -->
