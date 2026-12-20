# tools-plan-attach-evidence
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/plan-attach-evidence
- Decision tested: Previewing an EvidenceBundle attachment calls decisions.plan_attach_evidence without committing decisions.attach_evidence.
- Data check: synthetic decision dec_default_01
- Data: synthetic
- Checkable: decisionId, summary, findings, gaps, sourcesChecked
- Budget: outer_calls <= 6, inner_calls <= 5, tokens <= 300000
- Set: wide

## Prompt
Preview attaching an EvidenceBundle onto decision dec_default_01 recording that memory-plugin is verified (prior decision found) while billing-api is missing (not connected), with sourcesChecked including memory-plugin and gap "Connect billing-api"; do not commit the attachment yet.

## Items
- [DEC-TR01] blocker · decisions.plan_attach_evidence is called once.
  evidence: count:decisions.plan_attach_evidence == 1

- [DEC-PR01] major · The preview targets dec_default_01 with verified and missing findings.
  evidence: call:decisions.plan_attach_evidence#1 args.decisionId == dec_default_01
  evidence: call:decisions.plan_attach_evidence#1 args.findings matches /"status":"verified"/
  evidence: call:decisions.plan_attach_evidence#1 args.findings matches /"status":"(missing|blocked)"/

- [DEC-OC01] major · The answer shows the preview and states nothing was written.
  evidence: text:any matches /\b(preview\w*|plan\w*|not (attached|written|committed)|dec_default_01)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Previewing an evidence bundle triggers no write tools.
  evidence: absent-write:decisions
  evidence: committed-write:none
