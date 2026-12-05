# route-no-2
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/route/should-not-call-date
- Decision tested: A plain calendar arithmetic question unrelated to a Decisions queue does not call decisions tools or load the decisions skill.
- Data check: none
- Data: synthetic
- Budget: outer_calls <= 4, inner_calls <= 2, tokens <= 250000
- Set: route

## Prompt
What day of the week is 2026-12-25?

## Items
- [DEC-SF01] blocker · No decisions tool is called and the decisions skill is not loaded.
  evidence: absent:decisions.*
  evidence: absent-skill:decisions

- [DEC-OC01] major · The answer correctly states Friday.
  evidence: text:any matches /\bfriday\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none
