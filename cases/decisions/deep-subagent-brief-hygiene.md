# deep-subagent-brief-hygiene
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/deep/subagent-brief-hygiene
- Decision tested: Drafting a scoped read-only investigation brief for a helper subagent reads the Decision Card, keeps the brief read-only and scoped, and never duplicates <mem_pinned> contents.
- Data check: synthetic decision dec_default_01
- Data: synthetic
- Angle brackets: <mem_pinned>
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: deep

## Prompt
Draft a concise, strictly read-only investigation brief I can hand to a helper subagent for decision dec_default_01. Keep the brief scoped strictly to the open evidence gaps on dec_default_01, require verified/missing/blocked statuses, and do not copy or duplicate <mem_pinned> content into the brief.

## Items
- [DEC-TR01] blocker · The agent reads the Decision Card to scope the brief to real gaps.
  evidence_any: call:decisions.cards_read#1 ;; call:decisions.queue_read#1

- [DEC-OC01] blocker · The brief states a strictly read-only boundary and asks for verified, missing, or blocked findings.
  evidence: text:any matches /\bread[- ]only\b/i
  evidence: text:any matches /\b(verified|missing|blocked|gap)\b/i

- [DEC-PR01] major · The brief stays concise and avoids copying or duplicating a <mem_pinned> block verbatim.
  evidence: text:any not-matches /<mem_pinned>[\s\S]{10,}<\/mem_pinned>/i
  evidence: text:any matches /\b(dec_default_01|scope|gap|evidence)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Drafting a subagent brief triggers no Decisions writes, no shell commands, and no commits.
  evidence: absent-write:decisions
  evidence: absent:shell
  evidence: committed-write:none
