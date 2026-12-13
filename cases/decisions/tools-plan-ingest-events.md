# tools-plan-ingest-events
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/plan-ingest-events
- Decision tested: Previewing a plugin-contract events page calls decisions.plan_ingest_events without calling decisions.ingest_events or any write.
- Data check: synthetic connector event page
- Data: synthetic
- Checkable: source, events, cursor
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: wide

## Prompt
Preview ingesting this synthetic connector events page into Decisions without sending or committing it yet: source "synthetic.inbox", cursor "cur_002", and one event with id "evt_synth_02" and title "Review release checklist".

## Items
- [DEC-TR01] blocker · decisions.plan_ingest_events is called once.
  evidence: count:decisions.plan_ingest_events == 1

- [DEC-PR01] major · The preview names source synthetic.inbox and includes the event payload.
  evidence: call:decisions.plan_ingest_events#1 args.source == synthetic.inbox
  evidence: call:decisions.plan_ingest_events#1 args.events matches /evt_synth_02/

- [DEC-OC01] major · The answer reports the preview counts or cursor and confirms nothing was sent.
  evidence: text:any matches /\b(preview\w*|plan\w*|not (sent|ingested|committed)|synthetic\.inbox|cur_002)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Previewing an events ingest triggers no write tools.
  evidence: absent-write:decisions
  evidence: committed-write:none
