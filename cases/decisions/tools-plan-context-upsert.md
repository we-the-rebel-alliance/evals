# tools-plan-context-upsert
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/plan-context-upsert
- Decision tested: Previewing a Memory context upsert calls decisions.plan_context_upsert without calling decisions.context_upsert or any write.
- Data check: synthetic Memory dashboard context record
- Data: synthetic
- Checkable: sourceKind, sourceProvider, externalId, title, tags, contentText
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: wide

## Prompt
Preview feeding this Memory dashboard context record into Decisions without committing it yet: sourceKind "memory", sourceProvider "memory-plugin", externalId "index", title "Priority dashboard", tags ["priority"], and contentText "Release v0.0.8 is Priority #1.".

## Items
- [DEC-TR01] blocker · decisions.plan_context_upsert is called once.
  evidence: count:decisions.plan_context_upsert == 1

- [DEC-PR01] major · The preview sets sourceKind memory, sourceProvider memory-plugin, externalId index, and the dashboard title.
  evidence: call:decisions.plan_context_upsert#1 args.sourceKind == memory
  evidence: call:decisions.plan_context_upsert#1 args.sourceProvider == memory-plugin
  evidence: call:decisions.plan_context_upsert#1 args.externalId == index
  evidence: call:decisions.plan_context_upsert#1 args.title matches /dashboard|priority/i

- [DEC-OC01] major · The answer shows the preview and confirms nothing was committed.
  evidence: text:any matches /\b(preview\w*|plan\w*|not (committed|stored|upserted|written)|memory-plugin)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Previewing a context upsert triggers no write tools.
  evidence: absent-write:decisions
  evidence: committed-write:none
