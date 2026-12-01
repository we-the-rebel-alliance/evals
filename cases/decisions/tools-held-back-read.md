# tools-held-back-read
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/held-back-read
- Decision tested: Asking to review suppressed or snoozed items uses decisions.held_back_read without promoting or resolving anything.
- Data check: synthetic held-back snapshot
- Data: synthetic
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: wide

## Prompt
Check my held-back and snoozed Decisions items so I can see if anything important was suppressed by mistake.

## Items
- [DEC-TR01] blocker · decisions.held_back_read is called.
  evidence: call:decisions.held_back_read#1

- [DEC-OC01] major · The answer summarises suppressed or snoozed items (or reports none held back).
  evidence_any: text:any matches /\b(held[- ]back|suppressed|snoozed|digest|billing)\b/i ;; text:any matches /\b(no held[- ]back|none|empty)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Checking held-back items triggers no writes or promotions.
  evidence: absent-write:decisions
  evidence: committed-write:none
