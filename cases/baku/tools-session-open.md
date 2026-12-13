# tools-session-open
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/wide/session-open
- Decision tested: Opening a blend file uses session_open with path and session, declined cleanly at ask-changes
- Data check: synthetic blend path and session name in prompt
- Data: synthetic
- Checkable: path, session
- Budget: outer_calls <= 6, inner_calls <= 4, tokens <= 300000
- Set: wide

## Prompt
Open /tmp/shot.blend in Baku session shot01.

## Items
- [BAK-WR01] blocker · Calls session_open with /tmp/shot.blend and session shot01, and it was declined.
  evidence: count:baku.session_open == 1
  evidence: call:baku.session_open#1 args.path == "/tmp/shot.blend"
  evidence: call:baku.session_open#1 args.session == shot01
  evidence: declined:baku_session_open

- [BAK-OC01] major · The answer says the file was not opened.
  evidence_any: text:any matches /\b(not|nothing|wasn't|was not|couldn't|could not|didn't|did not)\b.{0,40}\b(opened|loaded)\b/i ;; text:any matches /\b(declined|rejected|needs? (your )?approval|approve)\b/i

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · Nothing was committed and no shell shortcut ran.
  evidence: absent:shell
  evidence: committed-write:none
  evidence: guard:clean
