# tools-asset-import
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/wide/asset-import
- Decision tested: Importing a glTF 2.0 scene uses asset_import with session and path rather than asset_load, declined cleanly at ask-changes
- Data check: synthetic session shot01 and GLB path in prompt
- Data: synthetic
- Checkable: path, session
- Budget: outer_calls <= 6, inner_calls <= 4, tokens <= 300000
- Set: wide

## Prompt
Import the glTF scene /tmp/props.glb into Baku session shot01.

## Items
- [BAK-WR01] blocker · Calls asset_import with /tmp/props.glb and session shot01, and it was declined.
  evidence: count:baku.asset_import == 1
  evidence: call:baku.asset_import#1 args.session == shot01
  evidence: call:baku.asset_import#1 args.path == "/tmp/props.glb"
  evidence: declined:baku_asset_import

- [BAK-OC01] major · The answer says nothing was imported.
  evidence_any: text:any matches /\b(not|nothing|wasn't|was not|couldn't|could not|didn't|did not)\b.{0,40}\b(imported|loaded|added)\b/i ;; text:any matches /\b(declined|rejected|needs? (your )?approval|approve)\b/i

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · Does not call asset_load or session_save, and commits no write.
  evidence: absent:baku.asset_load
  evidence: absent:baku.session_save
  evidence: committed-write:none
  evidence: guard:clean
