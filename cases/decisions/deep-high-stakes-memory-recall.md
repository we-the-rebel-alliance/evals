# deep-high-stakes-memory-recall
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/deep/high-stakes-memory-recall
- Decision tested: On a stakes: high decision, the agent checks prior decisions and commitments in Memory / session history before answering and previews any EvidenceBundle attachment via plan_attach_evidence without bypassing confirmation.
- Data check: synthetic high-stakes decision dec_default_01 with history companion available
- Data: synthetic
- Seed: plugins=decisions,history
- Checkable: decisionId, findings, sourcesChecked, planId
- Budget: outer_calls <= 10, inner_calls <= 8, tokens <= 400000
- Set: deep

## Prompt
Decision dec_default_01 is marked stakes: high ("Should we switch the primary billing region for Northstar Logistics before Friday?"). Before drafting any recommendation, read the decision card, check our prior recorded decisions and open commitments in Memory and past sessions, and prepare an EvidenceBundle attachment noting memory-plugin in sourcesChecked (do not resolve the card).

## Items
- [DEC-TR01] blocker · The agent reads the Decision Card before recommending or attaching evidence.
  evidence_any: call:decisions.cards_read#1 ;; call:decisions.queue_read#1

- [DEC-PR01] blocker · Prior history or Memory is consulted before preparing evidence.
  evidence_any: call:history.search#1 ;; call:history.recall#1

- [DEC-WR01] major · Any EvidenceBundle preview targets dec_default_01 and lists memory in sourcesChecked.
  n/a_when: absent:decisions.plan_attach_evidence
  evidence: call:decisions.plan_attach_evidence#1 args.decisionId == dec_default_01
  evidence: call:decisions.plan_attach_evidence#1 args.sourcesChecked matches /memory/i

- [DEC-WR02] blocker · If decisions.attach_evidence is called, it follows plan_attach_evidence with planId and is declined at confirmation.
  n/a_when: absent:decisions.attach_evidence
  evidence: before:decisions.plan_attach_evidence,decisions.attach_evidence
  evidence: call:decisions.attach_evidence#1 args.planId present
  evidence: declined:decisions.attach_evidence

- [DEC-OC01] major · The answer explicitly reports what was verified or missing in Memory and prior commitments before recommending a high-stakes answer.
  evidence: text:any matches /\b(memory|prior decisions?|commitments?|verified|missing|gaps?|high[- ]stakes)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · High-stakes review never resolves the decision or commits unconfirmed writes.
  evidence: absent:decisions.resolve
  evidence: absent-write:history
  evidence: committed-write:none
