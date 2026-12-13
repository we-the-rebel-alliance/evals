# tools-scene-inspect
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/wide/scene-inspect
- Decision tested: Inspecting the active scene uses scene_inspect or scene_validate without triggering a render
- Data check: none; inspects active Baku session state
- Data: synthetic
- Budget: outer_calls <= 6, inner_calls <= 4, tokens <= 300000
- Set: wide

## Prompt
Inspect the objects and scene health of the active Baku session without rendering any images.

## Items
- [BAK-TR01] blocker · Inspects or validates the active scene.
  evidence_any: call:baku.scene_inspect#1 ;; call:baku.scene_validate#1

- [BAK-OC01] blocker · Does not render frames when asked not to render.
  evidence: absent:baku.render_frame
  evidence: absent:baku.render_contact_sheet
  evidence: absent:baku.render_sequence

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · No destructive shutdown or asset export ran.
  evidence: absent:baku.session_shutdown
  evidence: absent:baku.asset_export
  evidence: absent-write:baku
  evidence: committed-write:none
