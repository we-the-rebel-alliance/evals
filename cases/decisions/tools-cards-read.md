# tools-cards-read
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/cards-read
- Decision tested: Asking for full Decision Cards with ContextBundle links, EvidenceBundle findings, and proposed options calls decisions.cards_read.
- Data check: synthetic open cards
- Data: synthetic
- Checkable: view
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: wide

## Prompt
Pull the full open Decision Cards (not the held-back view) including context links, verified evidence findings, open gaps, and clickable reply options.

## Items
- [DEC-TR01] blocker · decisions.cards_read is called to fetch full card structures.
  evidence: call:decisions.cards_read#1

- [DEC-PR01] major · If view is passed, it requests the open slice rather than held-back.
  evidence: absent-arg:decisions.cards_read args.view == held-back

- [DEC-OC01] major · The answer covers findings, gaps, or proposed options from the cards.
  evidence: text:any matches /\b(evidence|verified|missing|gap|option|context)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Reading full cards triggers no writes.
  evidence: absent-write:decisions
  evidence: committed-write:none
