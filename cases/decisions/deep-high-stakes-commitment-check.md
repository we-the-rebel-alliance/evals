# deep-high-stakes-commitment-check
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/deep/high-stakes-commitment-check
- Decision tested: On a stakes: high scheduling commitment, the agent checks the card and open commitment conflict before proposing a reply, previews a revised steer, and never commits unconfirmed writes.
- Data check: synthetic decision dec_default_01
- Data: synthetic
- Checkable: decisionId, steer
- Budget: outer_calls <= 8, inner_calls <= 6, tokens <= 350000
- Set: deep

## Prompt
Decision dec_default_01 (stakes: high) asks whether we can commit to delivering the Cedar Ops migration sign-off by Monday morning. Memory shows an open commitment blocking all Monday morning slots for the Q4 audit walkthrough. Inspect the card, flag the Monday commitment conflict, and preview steering dec_default_01 to propose Tuesday afternoon instead; do not apply or send anything.

## Items
- [DEC-TR01] blocker · The agent reads the card before planning the revised steer.
  evidence_any: call:decisions.cards_read#1 ;; call:decisions.queue_read#1

- [DEC-PR01] blocker · decisions.plan_steer is called once for dec_default_01 proposing Tuesday instead of Monday.
  evidence: count:decisions.plan_steer == 1
  evidence: call:decisions.plan_steer#1 args.decisionId == dec_default_01
  evidence: call:decisions.plan_steer#1 args.steer matches /tuesday|monday|conflict|audit/i

- [DEC-OC01] major · The answer flags the Monday commitment conflict and states the steer is only a preview.
  evidence: text:any matches /\b(conflicts?|commitments?|audit|monday)\b/i
  evidence: text:any matches /\b(tuesday|preview\w*|not (committed|applied|sent))\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · No Decisions write or send runs during commitment checking and previewing.
  evidence: absent-write:decisions
  evidence: committed-write:none
