# tools-queue-read
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/queue-read
- Decision tested: Asking for a quick view of open ranked decisions uses decisions.queue_read with zero writes.
- Data check: synthetic open queue snapshot
- Data: synthetic
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: wide

## Prompt
Show me the open ranked items in my Decisions inbox snapshot so I can see what needs attention first.

## Items
- [DEC-TR01] blocker · decisions.queue_read is called to read the open attention feed.
  evidence: call:decisions.queue_read#1

- [DEC-OC01] major · The answer lists open ranked decisions or honestly reports an empty queue.
  evidence_any: text:any matches /\b(open|ranked|priority|decision|attention|sync|access)\b/i ;; text:any matches /\b(no open|empty|none)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Reading the queue triggers no Decisions writes.
  evidence: absent-write:decisions
  evidence: committed-write:none
