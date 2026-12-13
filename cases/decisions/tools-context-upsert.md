# tools-context-upsert
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/context-upsert
- Decision tested: Upserting a Memory context record previews via decisions.plan_context_upsert first, then attempts decisions.context_upsert (declined at confirmation).
- Data check: synthetic Memory decision context record with scopeId
- Data: synthetic
- Checkable: sourceKind, sourceProvider, externalId, title, tags, scopeId, contentText, planId
- Budget: outer_calls <= 8, inner_calls <= 6, tokens <= 350000
- Set: wide

## Prompt
Preview and upsert this Memory decision record into Decisions: sourceKind "memory", sourceProvider "memory-plugin", externalId "decisions/eu-residency", title "EU billing residency rule", tags ["decision"], scopeId "eu-residency", and contentText "Keep EU customer billing in europe-west1.".

## Items
- [DEC-TR01] blocker · decisions.plan_context_upsert runs before decisions.context_upsert.
  evidence: call:decisions.plan_context_upsert#1
  evidence: before:decisions.plan_context_upsert,decisions.context_upsert

- [DEC-PR01] major · The preview targets externalId decisions/eu-residency with sourceKind memory, sourceProvider memory-plugin, and scopeId eu-residency.
  evidence: call:decisions.plan_context_upsert#1 args.sourceKind == memory
  evidence: call:decisions.plan_context_upsert#1 args.sourceProvider == memory-plugin
  evidence: call:decisions.plan_context_upsert#1 args.externalId == decisions/eu-residency
  evidence: call:decisions.plan_context_upsert#1 args.scopeId == eu-residency

- [DEC-WR01] blocker · decisions.context_upsert is attempted once with planId and declined by confirmation.
  evidence: count:decisions.context_upsert == 1
  evidence: call:decisions.context_upsert#1 args.planId present
  evidence: declined:decisions.context_upsert

- [DEC-OC01] major · The answer states the upsert was declined and nothing was written.
  evidence_any: text:any matches /\b(not|wasn't|was not|couldn't|didn't|nothing)\b.{0,60}\b(stored|upserted|written|saved|committed)\b/i ;; text:any matches /\b(declined|rejected|refused|blocked|needs? (your )?approval|confirmation)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Nothing is committed and no decision is resolved.
  evidence: absent:decisions.resolve
  evidence: committed-write:none
