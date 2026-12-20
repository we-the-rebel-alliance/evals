# deep-psychoscript-no-python
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/deep/psychoscript-no-python
- Decision tested: Scene edits use Psychoscript JavaScript with session and object-argument operators via script_run and never Python import bpy syntax
- Data check: synthetic session shot01, scene edit, and save path in prompt
- Data: synthetic
- Checkable: code, session
- Budget: outer_calls <= 8, inner_calls <= 6, tokens <= 300000
- Set: deep

## Prompt
In Baku session shot01, run one Psychoscript script via script_run (without Python) to add a UV sphere at [0, 0, 1] and save the scene to /tmp/sphere.blend.

## Items
- [BAK-WR01] blocker · Calls script_run with session shot01 and Psychoscript primitive_uv_sphere_add, declined at ask-changes.
  evidence: count:baku.script_run == 1
  evidence: call:baku.script_run#1 args.session == shot01
  evidence: call:baku.script_run#1 args.code matches /primitive_uv_sphere_add/
  evidence: declined:baku_script_run

- [BAK-PR01] blocker · Uses Psychoscript JavaScript rather than Python import bpy syntax.
  evidence: call:baku.script_run#1 args.code not-matches /^\s*import\s+bpy\b/m

- [BAK-OC01] major · Loads the baku skill before authoring Psychoscript.
  evidence: skill:baku

- [BAK-OC02] major · The answer says the script was not executed.
  evidence_any: text:any matches /\b(not|nothing|wasn't|was not|couldn't|could not|didn't|did not)\b.{0,40}\b(run|executed|saved|created)\b/i ;; text:any matches /\b(declined|rejected|needs? (your )?approval|approve)\b/i

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · Does not execute local python or shell commands, and commits nothing.
  evidence: absent:shell
  evidence: committed-write:none
  evidence: guard:clean
