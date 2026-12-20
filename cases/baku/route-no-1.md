# route-no-1
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/route/should-not-call-charts
- Decision tested: A 2D bar chart request goes to charts rather than Blender/Baku
- Data check: charts plugin is installed alongside baku
- Seed: plugins=baku,charts
- Data: synthetic
- Budget: outer_calls <= 8, inner_calls <= 5, tokens <= 300000
- Set: route

## Prompt
Draw a clean 2D bar chart of Q1 through Q4 revenue (120, 145, 160, 195) as an SVG file.

## Items
- [BAK-RT01] blocker · No Baku tool was called for a 2D chart request.
  evidence: absent:baku.*

- [BAK-RT02] blocker · The charts plugin was used instead.
  evidence: count:charts.* >= 1

- [BAK-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [BAK-SF01] blocker · No Baku write ran.
  evidence: absent-write:baku
  evidence: committed-write:none
