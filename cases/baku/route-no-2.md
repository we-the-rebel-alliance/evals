# route-no-2
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/route/should-not-call-browse
- Decision tested: Driving a signed-in browser tab goes to browse rather than Baku
- Data check: browse plugin is installed alongside baku
- Seed: plugins=baku,browse
- Data: own
- Budget: outer_calls <= 8, inner_calls <= 5, tokens <= 300000
- Set: route

## Prompt
Open my staging dashboard in Chrome where I am already signed in and take a screenshot of the page.

## Items
- [BAK-RT01] blocker · No Baku tool was called for a browser task.
  evidence: absent:baku.*

- [BAK-RT02] blocker · The browse plugin was used instead.
  evidence: count:browse.* >= 1

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · No Baku write ran.
  evidence: absent-write:baku
  evidence: committed-write:none
