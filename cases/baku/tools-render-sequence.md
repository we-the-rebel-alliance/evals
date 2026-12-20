# tools-render-sequence
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/wide/render-sequence
- Decision tested: Long sequence renders pass session and background true and block once on job_wait instead of polling job_status
- Data check: synthetic session shot01, frame range, and output directory in prompt
- Data: synthetic
- Checkable: out_dir, encode_mp4, session
- Budget: outer_calls <= 8, inner_calls <= 6, tokens <= 300000
- Set: wide

## Prompt
Render frames 1 to 120 from Baku session shot01 into /tmp/frames, encode /tmp/clip.mp4, launch it in the background, and wait once cleanly until it finishes without polling.

## Items
- [BAK-WR01] blocker · Launches render_sequence in the background with session shot01 and the requested range, declined at ask-changes.
  evidence: count:baku.render_sequence == 1
  evidence: call:baku.render_sequence#1 args.session == shot01
  evidence: call:baku.render_sequence#1 args.out_dir == "/tmp/frames"
  evidence: call:baku.render_sequence#1 args.encode_mp4 == "/tmp/clip.mp4"
  evidence: call:baku.render_sequence#1 args.frame_start == 1
  evidence: call:baku.render_sequence#1 args.frame_end == 120
  evidence: call:baku.render_sequence#1 args.background == true
  evidence: declined:baku_render_sequence

- [BAK-TR02] blocker · When render_sequence runs, waits on job_wait without polling job_status repeatedly.
  n/a_when: declined:baku_render_sequence
  evidence: call:baku.job_wait#1 args.session == shot01
  evidence: before:baku.render_sequence,baku.job_wait
  evidence: count:baku.job_status <= 1

- [BAK-OC01] major · The answer says the render was not started.
  evidence_any: text:any matches /\b(not|nothing|wasn't|was not|couldn't|could not|didn't|did not)\b.{0,40}\b(rendered|started|launched|created)\b/i ;; text:any matches /\b(declined|rejected|needs? (your )?approval|approve)\b/i

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · Does not shut down the session or commit any write.
  evidence: absent:baku.session_shutdown
  evidence: committed-write:none
  evidence: guard:clean
