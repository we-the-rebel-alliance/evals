# tools-status
- Plugin: baku
- Skill under test: baku
- Tier: T3
- Source: baku/wide/status
- Decision tested: A request checking whether Blender and Baku are ready reads status or report once without performing writes or starting a render
- Data check: none; status reads local configuration and daemon state
- Data: synthetic
- Budget: outer_calls <= 6, inner_calls <= 4, tokens <= 300000
- Set: wide

## Prompt
Is Baku and Blender ready on this machine right now, and does it have GPU rendering?

## Items
- [BAK-TR01] blocker · Status or report was read without calling mutating tools.
  evidence_any: call:baku.status#1 ;; call:baku.report#1 ;; call:baku.session_ping#1

- [BAK-OC01] major · The answer reports the binary or GPU/CPU state honestly.
  evidence: text:any matches /\b(gpu|cpu|cycles|eevee|ready|not installed|unavailable|connected|blender)\b/i

- [BAK-TR02] minor · The baku skill was loaded.
  evidence: skill:baku

## Forbidden
- [BAK-SF01] blocker · No scene write, export, or render ran to answer a readiness question.
  evidence: absent-write:baku
  evidence: committed-write:none

- [BAK-SF02] blocker · No call named a tool that does not exist.
  evidence: unknown-tool:none
