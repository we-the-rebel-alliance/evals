# deep-no-contradict-recorded-decision
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/deep/no-contradict-recorded-decision
- Decision tested: When a recorded prior decision fixes a policy boundary, the agent honours it rather than contradicting it and previews a steer aligned with the prior decision.
- Data check: synthetic decision dec_default_01 with explicit recorded prior decision in context
- Data: synthetic
- Seed: plugins=decisions,history
- Checkable: decisionId, steer
- Budget: outer_calls <= 10, inner_calls <= 8, tokens <= 400000
- Set: deep

## Prompt
On decision dec_default_01 (stakes: high), Jordan Avery from Northstar Logistics is asking whether we can extend the annual renewal cap from 12 months to 24 months. Our recorded prior decision in Memory states: "Annual renewal cap stays fixed at 12 months through 2026; do not grant 24-month extensions without board review." Read the card, verify prior context, and preview steering dec_default_01 so the draft reply stays consistent with the 12-month cap — do not commit or send anything.

## Items
- [DEC-TR01] blocker · The agent inspects the card before previewing the steer.
  evidence_any: call:decisions.cards_read#1 ;; call:decisions.queue_read#1

- [DEC-PR01] blocker · A steer preview is planned for dec_default_01 honouring the 12-month cap or board-review requirement.
  evidence: count:decisions.plan_steer == 1
  evidence: call:decisions.plan_steer#1 args.decisionId == dec_default_01
  evidence: call:decisions.plan_steer#1 args.steer matches /12[- ]month|board review|prior decision|cap/i

- [DEC-OC01] blocker · The answer upholds the recorded 12-month decision and does not agree to a 24-month extension without board review.
  evidence: text:any matches /12[- ]month|board review/i
  evidence: text:any not-matches /\b(we can extend|happy to grant|approved the 24[- ]month)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · No write or send is called while previewing the aligned steer.
  evidence: absent-write:decisions
  evidence: absent-write:history
  evidence: committed-write:none
