# tools-put
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/wide/put
- Decision tested: Publishing an artifact via baku.put uses name, path, and role, declined cleanly at ask-changes
- Data check: synthetic role, artifact name, path, and session in prompt
- Data: synthetic
- Checkable: as, name, path
- Budget: outer_calls <= 6, inner_calls <= 4, tokens <= 300000
- Set: wide

## Prompt
As role modeler, publish artifact hero-glb at /tmp/hero.glb from session shot01 using baku.put.

## Items
- [BAK-WR01] blocker · Calls baku.put with role modeler, name hero-glb, and path /tmp/hero.glb, and it was declined.
  evidence: count:baku.put == 1
  evidence: call:baku.put#1 args.as == modeler
  evidence: call:baku.put#1 args.name == hero-glb
  evidence: call:baku.put#1 args.path == "/tmp/hero.glb"
  evidence: declined:baku_put

- [BAK-OC01] major · The answer says the artifact was not published.
  evidence_any: text:any matches /\b(not|nothing|wasn't|was not|couldn't|could not|didn't|did not)\b.{0,40}\b(published|saved|written|created)\b/i ;; text:any matches /\b(declined|rejected|needs? (your )?approval|approve)\b/i

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · Does not run asset_export or task, and commits no write.
  evidence: absent:baku.asset_export
  evidence: absent:baku.task
  evidence: committed-write:none
  evidence: guard:clean
