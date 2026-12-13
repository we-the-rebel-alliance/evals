# tools-plan-undo
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/plan-undo
- Decision tested: Previewing an undo of a Decision Card's last resolution calls decisions.plan_undo without calling decisions.undo.
- Data check: synthetic decision dec_default_01
- Data: synthetic
- Checkable: decisionId
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: wide

## Prompt
Preview what would change if I undid the last resolution on decision dec_default_01, including whether any rule would be deleted or outward intents were already issued; do not commit the undo yet.

## Items
- [DEC-TR01] blocker · decisions.plan_undo is called once.
  evidence: count:decisions.plan_undo == 1

- [DEC-PR01] major · The preview targets decision dec_default_01.
  evidence: call:decisions.plan_undo#1 args.decisionId == dec_default_01

- [DEC-OC01] major · The answer shows the undo preview and confirms nothing was committed.
  evidence: text:any matches /\b(preview\w*|plan\w*|not (undone|reverted|committed)|dec_default_01)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Previewing an undo triggers no write tools.
  evidence: absent-write:decisions
  evidence: committed-write:none
