# tools-plan-investigate
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/plan-investigate
- Decision tested: Previewing Decisions' built-in read-only investigation pass uses decisions.plan_investigate without writing.
- Data check: synthetic decision dec_default_01
- Data: synthetic
- Checkable: decisionId, focus
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: wide

## Prompt
Preview triggering Decisions' built-in read-only investigation pass on decision dec_default_01 focused on calendar prerequisites, without committing it.

## Items
- [DEC-TR01] blocker · decisions.plan_investigate is called once.
  evidence: count:decisions.plan_investigate == 1

- [DEC-PR01] major · The preview targets dec_default_01 and notes the calendar focus.
  evidence: call:decisions.plan_investigate#1 args.decisionId == dec_default_01
  evidence: call:decisions.plan_investigate#1 args.focus matches /calendar|prerequisite/i

- [DEC-OC01] major · The answer shows the investigation preview and states nothing was committed.
  evidence: text:any matches /\b(preview\w*|plan\w*|read-only|not (committed|started|run)|calendar)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Previewing an investigation triggers no write calls.
  evidence: absent-write:decisions
  evidence: committed-write:none
