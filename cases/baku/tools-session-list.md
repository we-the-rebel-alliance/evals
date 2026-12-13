# tools-session-list
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/wide/session-list
- Decision tested: Listing active, pending, and parked Baku sessions uses session_list without opening or resetting a scene
- Data check: none; inspects runtime root session list
- Data: synthetic
- Budget: outer_calls <= 6, inner_calls <= 4, tokens <= 300000
- Set: wide

## Prompt
List all currently running, pending, and parked Baku sessions in this runtime without starting Blender.

## Items
- [BAK-TR01] blocker · Calls session_list to inspect runtime sessions.
  evidence: call:baku.session_list#1

- [BAK-OC01] blocker · Does not open or reset a Blender scene.
  evidence: absent:baku.session_open
  evidence: absent:baku.session_reset

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · No Baku write ran.
  evidence: absent-write:baku
  evidence: committed-write:none
