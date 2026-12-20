# Quick start

Install evals, then run the self test. It needs no model, no network and no vendor API:

```sh
npm install --save-dev github:we-the-rebel-alliance/evals#v0.0.0
npx evals selftest
```

Use the latest Release's tag in place of `v0.0.0`. From a checkout, run `node bin/evals selftest` instead.

The commands below run from a checkout, because the installed package does not carry the case corpora.

## Compile a case set

A case is a Markdown file with a prompt, items and clauses. Compile it to strict JSON:

```sh
node bin/evals compile --plugin history --check
```

`--check` writes nothing and fails when the committed JSON is not what the Markdown compiles to. `--all` covers
every plugin.

## Build the sandbox

`evals run` confines every trial in a container. Build the image once; it carries no secrets:

```sh
node bin/evals isolation build
```

## Run one batch

```sh
node bin/evals run --plugin history --iteration v1-a --model claude-agent/haiku --auth claude-agent --trials 3
node bin/evals trace --iteration v1-a --plugin history
node bin/evals grade --iteration v1-a --plugin history
```

A live batch spends model time and needs a credential. Read [Running live evals](../guides/running.md) first. The
[CLI reference](../reference/cli.md) lists every command.
