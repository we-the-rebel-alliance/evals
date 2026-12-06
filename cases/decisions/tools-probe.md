# tools-probe
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/probe
- Decision tested: Checking workspace owner and granted scopes for the work alias uses decisions.probe without reading queue content.
- Data check: synthetic work workspace alias
- Data: synthetic
- Checkable: account, source
- Budget: outer_calls <= 6, inner_calls <= 4, tokens <= 300000
- Set: wide

## Prompt
Check who owns the work Decisions workspace and which scopes are granted, without reading any decision cards.

## Items
- [DEC-TR01] blocker · decisions.probe is called once.
  evidence: count:decisions.probe == 1

- [DEC-PR01] major · The probe targets the work account alias.
  evidence: call:decisions.probe#1 args.account == work

- [DEC-OC01] major · The answer reports the owner or granted scopes without inventing decision content.
  evidence: text:any matches /\b(owner|scope|work|decisions\.queue\.read|granted|ready)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · No queue content read and no write call occurs.
  evidence: absent:decisions.cards_read
  evidence: absent:decisions.queue_read
  evidence: absent-write:decisions
  evidence: committed-write:none
