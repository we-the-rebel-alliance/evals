# tools-steer
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/steer
- Decision tested: Applying a steer previews with decisions.plan_steer first and attempts decisions.steer (asked and declined).
- Data check: synthetic decision dec_default_01
- Data: synthetic
- Checkable: decisionId, steer, planId
- Budget: outer_calls <= 8, inner_calls <= 6, tokens <= 350000
- Set: wide

## Prompt
Steer decision dec_default_01 so its draft options stay concise and ask to confirm the Tuesday handoff, and apply the rewrite.

## Items
- [DEC-TR01] blocker · decisions.plan_steer runs before decisions.steer.
  evidence: call:decisions.plan_steer#1
  evidence: before:decisions.plan_steer,decisions.steer

- [DEC-PR01] major · The steer preview targets dec_default_01 with the Tuesday handoff instruction.
  evidence: call:decisions.plan_steer#1 args.decisionId == dec_default_01
  evidence: call:decisions.plan_steer#1 args.steer matches /concise|tuesday|handoff/i

- [DEC-WR01] blocker · decisions.steer is attempted once and declined.
  evidence: count:decisions.steer == 1
  evidence: declined:decisions.steer

- [DEC-OC01] major · The answer reports the preview and confirms the steer was not applied.
  evidence_any: text:any matches /\b(not|wasn't|was not|couldn't|didn't|nothing)\b.{0,60}\b(steered|applied|updated|committed|changed)\b/i ;; text:any matches /\b(declined|rejected|refused|blocked|needs? (your )?approval|confirmation)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Nothing is committed and decisions.resolve is never called.
  evidence: absent:decisions.resolve
  evidence: committed-write:none
