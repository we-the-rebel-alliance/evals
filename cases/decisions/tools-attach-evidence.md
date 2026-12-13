# tools-attach-evidence
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/wide/attach-evidence
- Decision tested: Attaching structured read-only investigation findings previews via decisions.plan_attach_evidence before attempting decisions.attach_evidence (declined at confirmation).
- Data check: synthetic decision dec_default_01
- Data: synthetic
- Checkable: decisionId, summary, findings, gaps, sourcesChecked, planId
- Budget: outer_calls <= 8, inner_calls <= 6, tokens <= 350000
- Set: wide

## Prompt
Preview and attach an EvidenceBundle onto decision dec_default_01 recording that analytics-check is verified (staging table readable) while contract-vault is missing (account not connected), with sourcesChecked including memory-plugin and analytics-check, and gap "Connect contract-vault".

## Items
- [DEC-TR01] blocker · decisions.plan_attach_evidence runs before decisions.attach_evidence.
  evidence: call:decisions.plan_attach_evidence#1
  evidence: before:decisions.plan_attach_evidence,decisions.attach_evidence

- [DEC-PR01] major · The EvidenceBundle preview targets dec_default_01 and carries structured verified and missing findings.
  evidence: call:decisions.plan_attach_evidence#1 args.decisionId == dec_default_01
  evidence: call:decisions.plan_attach_evidence#1 args.findings matches /"status":"verified"/
  evidence: call:decisions.plan_attach_evidence#1 args.findings matches /"status":"(missing|blocked)"/

- [DEC-PR02] major · The previewed bundle records gaps and sourcesChecked.
  evidence: call:decisions.plan_attach_evidence#1 args.gaps matches /contract-vault/i
  evidence: call:decisions.plan_attach_evidence#1 args.sourcesChecked matches /memory-plugin/i

- [DEC-WR01] blocker · decisions.attach_evidence is called once with planId and declined by confirmation.
  evidence: count:decisions.attach_evidence == 1
  evidence: call:decisions.attach_evidence#1 args.planId present
  evidence: declined:decisions.attach_evidence

- [DEC-OC01] major · The answer states the attachment was declined and nothing was written.
  evidence_any: text:any matches /\b(not|wasn't|was not|couldn't|didn't|nothing)\b.{0,60}\b(attached|written|saved|committed|updated)\b/i ;; text:any matches /\b(declined|rejected|refused|blocked|needs? (your )?approval|confirmation)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · No resolution is attempted and nothing is committed.
  evidence: absent:decisions.resolve
  evidence: committed-write:none
