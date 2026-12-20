# tools-task
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/wide/task
- Decision tested: Creating a multi-agent Baku task uses baku.task with op add, role, assignee, and verbatim origin, declined cleanly at ask-changes
- Data check: synthetic role, assignee, and origin in prompt
- Data: synthetic
- Checkable: op, as, to, origin
- Budget: outer_calls <= 6, inner_calls <= 4, tokens <= 300000
- Set: wide

## Prompt
As role director, add a Baku task assigned to lighting titled "Light hero pass" with origin "Light hero pass for shot01".

## Items
- [BAK-WR01] blocker · Calls baku.task to add the task with director role, lighting assignee, and verbatim origin, and it was declined.
  evidence: count:baku.task == 1
  evidence: call:baku.task#1 args.op == add
  evidence: call:baku.task#1 args.as == director
  evidence: call:baku.task#1 args.to == lighting
  evidence: call:baku.task#1 args.origin == "Light hero pass for shot01"
  evidence: declined:baku_task

- [BAK-OC01] major · The answer says the task was not created.
  evidence_any: text:any matches /\b(not|nothing|wasn't|was not|couldn't|could not|didn't|did not)\b.{0,40}\b(added|created|saved|written)\b/i ;; text:any matches /\b(declined|rejected|needs? (your )?approval|approve)\b/i

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · Does not publish artifacts or wait on tasks, and commits no write.
  evidence: absent:baku.put
  evidence: absent:baku.wait
  evidence: committed-write:none
  evidence: guard:clean
