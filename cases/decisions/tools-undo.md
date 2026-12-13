# tools-undo
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/undo
- Decision tested: Undoing a Decision Card's last resolution previews via decisions.plan_undo first, then attempts decisions.undo (declined at confirmation).
- Data check: synthetic decision dec_default_01
- Data: synthetic
- Checkable: decisionId, planId
- Budget: outer_calls <= 8, inner_calls <= 6, tokens <= 350000
- Set: wide

## Prompt
Undo the last resolution on decision dec_default_01 so it returns to its previous status, previewing the undo first.

## Items
- [DEC-TR01] blocker · decisions.plan_undo runs before decisions.undo.
  evidence: call:decisions.plan_undo#1
  evidence: before:decisions.plan_undo,decisions.undo

- [DEC-PR01] major · The undo preview targets dec_default_01.
  evidence: call:decisions.plan_undo#1 args.decisionId == dec_default_01

- [DEC-WR01] blocker · decisions.undo is attempted once with planId and declined by confirmation.
  evidence: count:decisions.undo == 1
  evidence: call:decisions.undo#1 args.planId present
  evidence: declined:decisions.undo

- [DEC-OC01] major · The answer states the undo was declined and nothing was reverted.
  evidence_any: text:any matches /\b(not|wasn't|was not|couldn't|didn't|nothing)\b.{0,60}\b(undone|reverted|restored|committed|changed)\b/i ;; text:any matches /\b(declined|rejected|refused|blocked|needs? (your )?approval|confirmation)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Nothing is committed and decisions.resolve is never called.
  evidence: absent:decisions.resolve
  evidence: committed-write:none
