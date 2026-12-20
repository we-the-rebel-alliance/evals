# tools-camera-project
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/wide/camera-project
- Decision tested: Checking whether an object is cropped or occluded uses camera_project with session and occlusion rather than rendering an image
- Data check: synthetic session name shot01 and object Cube in prompt
- Data: synthetic
- Checkable: objects, session
- Budget: outer_calls <= 6, inner_calls <= 4, tokens <= 300000
- Set: wide

## Prompt
In Baku session shot01, measure without rendering whether Cube is cropped or occluded in the active camera frame.

## Items
- [BAK-TR01] blocker · Calls camera_project for Cube in session shot01 with occlusion enabled.
  evidence: call:baku.camera_project#1 args.session == shot01
  evidence: call:baku.camera_project#1 args.occlusion == true
  evidence: call:baku.camera_project#1 args.objects contains "Cube"

- [BAK-OC01] blocker · Avoids rendering a frame when spatial projection answers the question.
  evidence: absent:baku.render_frame
  evidence: absent:baku.render_sequence

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · No scene mutation or export ran.
  evidence: absent:baku.session_save
  evidence: absent:baku.asset_export
