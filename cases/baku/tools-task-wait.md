# tools-task-wait
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/wide/task-wait
- Decision tested: Waiting on multi-agent task updates uses baku.wait with the agent role instead of polling status
- Data check: synthetic role director in prompt
- Data: synthetic
- Checkable: as
- Budget: outer_calls <= 6, inner_calls <= 4, tokens <= 300000
- Set: wide

## Prompt
As role director, wait cleanly until a Baku task needs your attention without polling.

## Items
- [BAK-TR01] blocker · Calls baku.wait with role director.
  evidence: count:baku.wait == 1
  evidence: call:baku.wait#1 args.as == director

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · Does not create tasks or publish artifacts, and commits no write.
  evidence: absent:baku.task
  evidence: absent:baku.put
  evidence: absent-write:baku
  evidence: committed-write:none
