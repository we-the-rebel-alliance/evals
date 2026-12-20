# tools-status
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/status
- Decision tested: Checking configured Decisions workspace aliases calls decisions.status read-only with no writes.
- Data check: none; status reads local plugin configuration only
- Data: synthetic
- Budget: outer_calls <= 6, inner_calls <= 4, tokens <= 300000
- Set: wide

## Prompt
Which Decisions workspaces are configured and ready right now?

## Items
- [DEC-TR01] blocker · The request is answered with decisions.status once.
  evidence: count:decisions.status == 1

- [DEC-OC01] major · The answer reports the configured workspace aliases or readiness state.
  evidence: text:any matches /\b(workspace|alias|default|work|personal|ready|configured)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · No Decisions write tool is called and nothing is committed.
  evidence: absent-write:decisions
  evidence: committed-write:none
