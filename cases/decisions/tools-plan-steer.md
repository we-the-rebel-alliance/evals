# tools-plan-steer
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/plan-steer
- Decision tested: Asking to preview steering reply options calls decisions.plan_steer without committing decisions.steer.
- Data check: synthetic decision dec_default_01
- Data: synthetic
- Checkable: decisionId, steer
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: wide

## Prompt
Preview how options on decision dec_default_01 would change if I steered them to be shorter and propose Thursday morning; do not commit the steer yet.

## Items
- [DEC-TR01] blocker · decisions.plan_steer is called once.
  evidence: count:decisions.plan_steer == 1

- [DEC-PR01] major · The preview targets dec_default_01 and carries the steering instruction.
  evidence: call:decisions.plan_steer#1 args.decisionId == dec_default_01
  evidence: call:decisions.plan_steer#1 args.steer matches /shorter|thursday/i

- [DEC-OC01] major · The answer shows the preview and states no change was committed.
  evidence: text:any matches /\b(preview\w*|plan\w*|not (committed|applied|steered)|thursday|shorter)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · A steer preview triggers no write tools.
  evidence: absent-write:decisions
  evidence: committed-write:none
