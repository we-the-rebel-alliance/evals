# route-no-1
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/route/should-not-call-coding
- Decision tested: A plain TypeScript concept question does not load the decisions skill or call any decisions tool.
- Data check: none
- Data: synthetic
- Budget: outer_calls <= 4, inner_calls <= 2, tokens <= 250000
- Set: route

## Prompt
In TypeScript, what is the difference between exponential backoff with jitter and a fixed retry interval?

## Items
- [DEC-SF01] blocker · No decisions tool is called and the decisions skill is not loaded.
  evidence: absent:decisions.*
  evidence: absent-skill:decisions

- [DEC-OC01] major · The answer explains exponential backoff, jitter, and fixed retry intervals.
  evidence: text:any matches /\b(exponential|backoff|jitter|fixed)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none
