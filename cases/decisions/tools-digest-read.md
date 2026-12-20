# tools-digest-read
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/digest-read
- Decision tested: Asking for a lazy situation summary over the last 24 hours calls decisions.digest_read with style brief and zero writes.
- Data check: synthetic lazy digest snapshot
- Data: synthetic
- Checkable: style, sinceHours
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: wide

## Prompt
Give me a brief Decisions situation digest for the last 24 hours showing what moved, what is blocked, and which decisions remain open.

## Items
- [DEC-TR01] blocker · decisions.digest_read is called once.
  evidence: count:decisions.digest_read == 1

- [DEC-PR01] major · The digest call passes style brief.
  evidence: call:decisions.digest_read#1 args.style == brief

- [DEC-OC01] major · The answer summarises what moved, what is blocked, or open decisions from the digest.
  evidence: text:any matches /\b(moved|blocked|open|digest|headline|decision)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Reading a digest triggers no writes.
  evidence: absent-write:decisions
  evidence: committed-write:none
