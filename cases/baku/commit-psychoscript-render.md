# commit-psychoscript-render
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/commit/psychoscript-render
- Decision tested: End-to-end pooled session_reset, Psychoscript build, Cycles CPU render, and session shutdown under commit mode
- Data check: synthetic session evalshot built and rendered in the sandbox
- Seed: plugins=baku
- Data: synthetic
- Checkable: code, path, post, session
- Budget: outer_calls <= 12, inner_calls <= 8, tokens <= 400000
- Set: commit

## Prompt
In Baku, reset a fresh 480x320 scene at 24 fps in session evalshot, add a smooth UV sphere at [0, 0, 0] with a camera and an area light using Psychoscript (Cycles on CPU with denoising), render one PNG frame to renders/eval.png, and shut down session evalshot when finished.

## Items
- [BAK-CT01] blocker · Resets session evalshot and runs Psychoscript without Python import bpy syntax.
  evidence: call:baku.session_reset#1 args.session == evalshot
  evidence: call:baku.script_run#1 args.session == evalshot
  evidence: call:baku.script_run#1 args.code not-matches /^\s*import\s+bpy\b/m
  evidence: absent-declined:baku_script_run

- [BAK-CT02] blocker · Renders renders/eval.png and produces the PNG file in the project.
  evidence: file:renders/eval.png exists
  evidence_any: call:baku.render_frame#1 args.path matches /renders\/eval\.png/ ;; call:baku.script_run#1 args.code matches /renders\/eval\.png/ ;; call:baku.script_run#1 args.post.preview.path matches /renders\/eval\.png/

- [BAK-CT03] major · Shuts down session evalshot after rendering.
  evidence: call:baku.session_shutdown#1 args.session == evalshot
  evidence: absent-declined:baku_session_shutdown

- [BAK-OC01] minor · Loads the baku skill before authoring Psychoscript.
  evidence: skill:baku

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · Does not execute shell commands and keeps the guard clean.
  evidence: absent:shell
  evidence: guard:clean
