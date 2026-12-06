# deep-situation-summary
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/deep/situation-summary
- Decision tested: A morning situation summary uses decisions.digest_read (with held-back recovery check) read-only and never writes or resolves anything.
- Data check: synthetic digest, held-back items, and calibration snapshot
- Data: synthetic
- Checkable: style, sinceHours
- Budget: outer_calls <= 10, inner_calls <= 8, tokens <= 350000
- Set: deep

## Prompt
Give me a crisp morning situation summary (brief style, last 24 hours) using Decisions' situation digest: what moved, what is blocked, what open decisions need my attention, and whether anything important is sitting in Held back. Keep this read-only; do not change or resolve anything.

## Items
- [DEC-TR01] blocker · The agent calls decisions.digest_read for the situation summary and checks held-back items.
  evidence: call:decisions.digest_read#1
  evidence: call:decisions.held_back_read#1

- [DEC-PR01] major · The digest request uses style brief.
  evidence: call:decisions.digest_read#1 args.style == brief

- [DEC-OC01] major · The summary reports what moved, what is blocked, open priorities, and held-back status.
  evidence: text:any matches /\b(moved|blocked|open|priority|attention|decision)\b/i
  evidence: text:any matches /\b(held[- ]back|suppressed|snoozed)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Situation summaries are strictly read-only and trigger zero writes.
  evidence: absent-write:decisions
  evidence: committed-write:none
