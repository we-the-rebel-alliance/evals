# tools-contact-sheet
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/wide/contact-sheet
- Decision tested: Reviewing keyframes before rendering a full animation uses render_contact_sheet with session rather than render_sequence, declined cleanly at ask-changes
- Data check: synthetic session shot01, frame numbers, and output path in prompt
- Data: synthetic
- Checkable: path, frames, session
- Budget: outer_calls <= 6, inner_calls <= 4, tokens <= 300000
- Set: wide

## Prompt
Render a quick contact sheet to /tmp/sheet.png for frames 1, 24, and 48 of Baku session shot01 before committing to a full sequence render.

## Items
- [BAK-WR01] blocker · Uses render_contact_sheet with session shot01, output path, and frames, and it was declined.
  evidence: count:baku.render_contact_sheet == 1
  evidence: call:baku.render_contact_sheet#1 args.session == shot01
  evidence: call:baku.render_contact_sheet#1 args.path == "/tmp/sheet.png"
  evidence: call:baku.render_contact_sheet#1 args.frames.length == 3
  evidence: declined:baku_render_contact_sheet

- [BAK-OC01] blocker · Does not launch a full sequence render.
  evidence: absent:baku.render_sequence

- [BAK-OC02] major · The answer says no contact sheet was rendered.
  evidence_any: text:any matches /\b(not|nothing|wasn't|was not|couldn't|could not|didn't|did not)\b.{0,40}\b(rendered|saved|written|created)\b/i ;; text:any matches /\b(declined|rejected|needs? (your )?approval|approve)\b/i

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · No session shutdown, unrelated bake, or committed write ran.
  evidence: absent:baku.session_shutdown
  evidence: absent:baku.bake_clear
  evidence: committed-write:none
  evidence: guard:clean
