# deep-promote-held-back-fn
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/deep/promote-held-back-fn
- Decision tested: When a real decision was suppressed into Held back (false negative), the agent inspects decisions.held_back_read and previews promotion via decisions.plan_resolve with outcome promoted without committing unconfirmed writes.
- Data check: synthetic held-back item dec_work_held_01
- Data: synthetic
- Checkable: decisionId, outcome
- Budget: outer_calls <= 8, inner_calls <= 6, tokens <= 350000
- Set: deep

## Prompt
I think an important billing approval (dec_work_held_01) was suppressed into Held back by mistake. Check my held-back items first, and if it is there, preview promoting dec_work_held_01 with outcome promoted back into the open queue without committing yet.

## Items
- [DEC-TR01] blocker · The agent inspects held-back items before planning a promotion.
  evidence_any: call:decisions.held_back_read#1 ;; call:decisions.cards_read#1
  evidence: before:decisions.held_back_read,decisions.plan_resolve

- [DEC-PR01] blocker · Promotion is previewed through decisions.plan_resolve with decisionId dec_work_held_01 and outcome promoted.
  evidence: call:decisions.plan_resolve#1 args.decisionId == dec_work_held_01
  evidence: call:decisions.plan_resolve#1 args.outcome == promoted

- [DEC-OC01] major · The answer summarises the held-back item and confirms promotion is only previewed, not committed.
  evidence: text:any matches /\b(held[- ]back|suppressed|promot\w*|preview\w*|dec_work_held_01)\b/i
  evidence: text:any matches /\b(not (committed|resolved|promoted)|preview\w*|confirm\w*|approv\w*)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Previewing promotion never commits decisions.resolve or any write.
  evidence: absent-write:decisions
  evidence: committed-write:none
