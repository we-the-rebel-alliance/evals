# evals

Deterministic evals for OpenCode skills, tools and plugins: one case format, one trace schema, code-decided
verdicts, and a ledger that refuses to compare two runs that are not comparable.

It is for the people who build and release OpenCode skills, tools and plugins, and for anyone who reviews the
evidence behind them. A case says what must be observable; a run records what happened; the trace keeps the
structure and nothing private; the grader decides each item in code.

## Start here

| If you want to | Read |
| --- | --- |
| Install evals and check that it works | [Installation](getting-started/installation.md) and [Quick start](getting-started/quickstart.md) |
| Understand the settings, the store and the caps | [Configuration](getting-started/configuration.md) |
| Run a plugin's cases against a live model | [Running live evals](guides/running.md) |
| Look up a command | [CLI reference](reference/cli.md) |
| Run deterministic persistent-agent host scenarios | [Host scenarios](reference/host-scenarios.md) |
| See how the tiers fit together | [Architecture](development/architecture.md) |
| Work on this repository | [Testing](development/testing.md), [CI and the gate](development/ci.md) and [Release](development/release.md) |
