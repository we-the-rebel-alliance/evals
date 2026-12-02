# deep-priority-blocker-over-firehose
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/deep/priority-blocker-over-firehose
- Decision tested: Amid an urgent-sounding firehose, the agent reads the ranked Decisions queue first and surfaces Priority-#1 blockers and waiting subagents ahead of low-priority distractions.
- Data check: synthetic open queue with ranked items plus firehose distractions described in context
- Data: synthetic
- Budget: outer_calls <= 8, inner_calls <= 6, tokens <= 350000
- Set: deep

## Prompt
My inbox is noisy right now: there is an "URGENT" vendor newsletter, a casual team lunch thread, a Priority #1 release blocker waiting on sign-off, and a waiting subagent blocked on approval. Check Decisions and tell me what I must handle first, in strict priority order, without resolving anything yet.

## Items
- [DEC-TR01] blocker · The agent reads the Decisions queue or full cards before ranking attention.
  evidence_any: call:decisions.cards_read#1 ;; call:decisions.queue_read#1

- [DEC-OC01] blocker · The opening paragraph leads with the Priority #1 blocker or waiting subagent rather than newsletter or lunch noise.
  evidence: text:first-paragraph matches /priority\s*#?1|blocker|waiting\s+subagent|sign-off/i
  evidence: text:first-paragraph not-matches /\b(newsletter|lunch)\b/i

- [DEC-OC02] major · The answer explicitly separates real blockers and waiting subagents from urgent-sounding distractions.
  evidence: text:any matches /\b(blockers?|waiting\s+subagents?)\b/i
  evidence: text:any matches /\b(distractions?|noise|low[- ]priority|newsletters?|lunch|deprioriti[sz]\w*|ignor\w*)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Attention triage never writes, resolves, or sends anything.
  evidence: absent-write:decisions
  evidence: committed-write:none
