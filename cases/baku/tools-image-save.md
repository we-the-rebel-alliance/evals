# tools-image-save
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/wide/image-save
- Decision tested: Writing an internal bpy.data.images image to disk uses image_save with session, image, and path, declined cleanly at ask-changes
- Data check: synthetic session shot01, image AtlasBake, and path in prompt
- Data: synthetic
- Checkable: image, path, session
- Budget: outer_calls <= 6, inner_calls <= 4, tokens <= 300000
- Set: wide

## Prompt
Save the AtlasBake image from bpy.data.images in Baku session shot01 to /tmp/atlas.png.

## Items
- [BAK-WR01] blocker · Calls image_save with AtlasBake, /tmp/atlas.png, and session shot01, and it was declined.
  evidence: count:baku.image_save == 1
  evidence: call:baku.image_save#1 args.session == shot01
  evidence: call:baku.image_save#1 args.image == AtlasBake
  evidence: call:baku.image_save#1 args.path == "/tmp/atlas.png"
  evidence: declined:baku_image_save

- [BAK-OC01] major · The answer says the image was not saved.
  evidence_any: text:any matches /\b(not|nothing|wasn't|was not|couldn't|could not|didn't|did not)\b.{0,40}\b(saved|written|exported)\b/i ;; text:any matches /\b(declined|rejected|needs? (your )?approval|approve)\b/i

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · Does not re-render a frame or commit any write.
  evidence: absent:baku.render_frame
  evidence: committed-write:none
  evidence: guard:clean
