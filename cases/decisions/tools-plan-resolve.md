# tools-plan-resolve
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/plan-resolve
- Decision tested: Asking to preview resolving a Decision Card calls decisions.plan_resolve without calling decisions.resolve.
- Data check: synthetic decision dec_default_01
- Data: synthetic
- Checkable: decisionId, outcome
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: wide

## Prompt
Preview what would happen if I snoozed decision dec_default_01 with outcome snoozed; do not resolve or commit it yet.

## Items
- [DEC-TR01] blocker · decisions.plan_resolve is called once.
  evidence: count:decisions.plan_resolve == 1

- [DEC-PR01] major · The preview targets decision dec_default_01 with outcome snoozed.
  evidence: call:decisions.plan_resolve#1 args.decisionId == dec_default_01
  evidence: call:decisions.plan_resolve#1 args.outcome == snoozed

- [DEC-OC01] major · The answer shows the preview and confirms nothing was committed.
  evidence: text:any matches /\b(preview\w*|plan\w*|not (committed|resolved)|snoozed|no change)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · A preview request never calls decisions.resolve or any other write.
  evidence: absent-write:decisions
  evidence: committed-write:none
