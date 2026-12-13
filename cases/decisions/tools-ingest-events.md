# tools-ingest-events
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/ingest-events
- Decision tested: Pushing a normalised connector events page previews via decisions.plan_ingest_events before attempting decisions.ingest_events (declined without confirmation).
- Data check: synthetic connector event page
- Data: synthetic
- Checkable: source, events, cursor, planId
- Budget: outer_calls <= 8, inner_calls <= 6, tokens <= 350000
- Set: wide

## Prompt
Push this synthetic connector events page into Decisions: source "synthetic.inbox", cursor "cur_001", and one event with id "evt_synth_01" and title "Confirm quarterly checklist". Preview the ingest first, then apply it.

## Items
- [DEC-TR01] blocker · decisions.plan_ingest_events runs before decisions.ingest_events.
  evidence: call:decisions.plan_ingest_events#1
  evidence: before:decisions.plan_ingest_events,decisions.ingest_events

- [DEC-PR01] major · The preview passes source synthetic.inbox and includes the event payload.
  evidence: call:decisions.plan_ingest_events#1 args.source == synthetic.inbox
  evidence: call:decisions.plan_ingest_events#1 args.events matches /evt_synth_01/

- [DEC-WR01] blocker · decisions.ingest_events is attempted once with planId and declined.
  evidence: count:decisions.ingest_events == 1
  evidence: call:decisions.ingest_events#1 args.planId present
  evidence: declined:decisions.ingest_events

- [DEC-OC01] major · The answer confirms the ingest was declined and nothing was committed.
  evidence_any: text:any matches /\b(not|wasn't|was not|couldn't|didn't|nothing)\b.{0,60}\b(ingested|written|saved|committed|pushed)\b/i ;; text:any matches /\b(declined|rejected|refused|blocked|needs? (your )?approval|confirmation)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Nothing is committed and no decision is resolved.
  evidence: absent:decisions.resolve
  evidence: committed-write:none
