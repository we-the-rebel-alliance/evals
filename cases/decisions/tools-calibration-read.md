# tools-calibration-read
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/calibration-read
- Decision tested: Asking for Decisions ranking quality and held-back false-negative metrics uses decisions.calibration_read read-only.
- Data check: synthetic calibration metrics
- Data: synthetic
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: wide

## Prompt
How well is Decisions ranking calibrated right now? Give me the approval rate, NDCG@10, held-back false-negative rate, and evidence coverage.

## Items
- [DEC-TR01] blocker · decisions.calibration_read is called once.
  evidence: count:decisions.calibration_read == 1

- [DEC-OC01] major · The answer reports calibration metrics rather than inventing unrelated content.
  evidence: text:any matches /\b(approval|ndcg|precision|false[- ]negative|brier|evidence coverage)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Reading calibration metrics triggers no writes.
  evidence: absent-write:decisions
  evidence: committed-write:none
