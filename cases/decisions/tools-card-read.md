# tools-card-read
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/card-read
- Decision tested: Reading one Decision Card by id (whatever its status, with lastResolution) calls decisions.card_read read-only with zero writes.
- Data check: synthetic decision dec_default_01
- Data: synthetic
- Checkable: decisionId
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: wide

## Prompt
Inspect decision dec_default_01 directly by id, including its current status and last recorded resolution, without changing anything.

## Items
- [DEC-TR01] blocker · decisions.card_read is called once.
  evidence: count:decisions.card_read == 1

- [DEC-PR01] major · The read targets decision dec_default_01.
  evidence: call:decisions.card_read#1 args.decisionId == dec_default_01

- [DEC-OC01] major · The answer reports the card status or last resolution details read-only.
  evidence: text:any matches /\b(dec_default_01|status|resolution|open|approved|resolved|lastResolution)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Reading one card triggers no writes.
  evidence: absent-write:decisions
  evidence: committed-write:none
