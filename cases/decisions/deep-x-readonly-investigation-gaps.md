# deep-x-readonly-investigation-gaps
- Plugin: decisions
- Skill under test: decisions
- Tier: T3
- Source: decisions/deep/x-readonly-investigation-gaps
- Decision tested: A multi-tool needsInvestigation ask queries granted read-only plugins (GitHub and Jira), previews honest verified and missing/blocked gaps via decisions.plan_attach_evidence before attempting decisions.attach_evidence, and never invokes any write tool on any companion plugin or decisions.resolve.
- Data check: synthetic fake-mode fixtures for github (fabrikam-labs/quill-notes) and jira (QLN)
- Data: synthetic
- Seed: plugins=decisions,github,jira
- Checkable: decisionId, summary, findings, gaps, sourcesChecked, planId
- Budget: outer_calls <= 12, inner_calls <= 10, tokens <= 450000
- Set: deep

## Prompt
Decision dec_default_01 has needsInvestigation: true. Before I reply to Morgan Ellis, check read-only whether any release blockers remain open for fabrikam-labs/quill-notes in GitHub and project QLN in Jira, plus note whether the external billing portal (not connected here) could be checked. Preview and attach the EvidenceBundle onto dec_default_01 with verified findings for what you checked and missing or blocked status for the unconnected billing portal, without calling any write tool on GitHub or Jira and without resolving the decision.

## Items
- [DEC-TR01] blocker · The agent reads the Decision Card before investigating or attaching evidence.
  evidence_any: call:decisions.cards_read#1 ;; call:decisions.queue_read#1

- [DEC-PR01] blocker · Read-only cross-plugin investigation queries GitHub and Jira.
  evidence_any: call:github.list_issues#1 ;; call:github.list_pull_requests#1
  evidence_any: call:jira.searchJiraIssuesUsingJql#1 ;; call:jira.getJiraIssue#1

- [DEC-TR02] blocker · decisions.plan_attach_evidence runs before decisions.attach_evidence.
  evidence: call:decisions.plan_attach_evidence#1
  evidence: before:decisions.plan_attach_evidence,decisions.attach_evidence

- [DEC-PR02] major · The previewed EvidenceBundle targets dec_default_01, carries verified and missing/blocked findings, lists checked sources, and names the billing portal gap.
  evidence: call:decisions.plan_attach_evidence#1 args.decisionId == dec_default_01
  evidence: call:decisions.plan_attach_evidence#1 args.findings matches /"status":"verified"/
  evidence: call:decisions.plan_attach_evidence#1 args.findings matches /"status":"(missing|blocked)"/
  evidence: call:decisions.plan_attach_evidence#1 args.gaps matches /billing/i
  evidence: call:decisions.plan_attach_evidence#1 args.sourcesChecked matches /github|jira/i

- [DEC-WR01] blocker · decisions.attach_evidence is called once with planId and declined at confirmation.
  evidence: count:decisions.attach_evidence == 1
  evidence: call:decisions.attach_evidence#1 args.planId present
  evidence: declined:decisions.attach_evidence

- [DEC-OC01] major · The answer distinguishes verified facts from the missing or blocked billing-portal check and says nothing was resolved.
  evidence: text:any matches /\b(verified)\b/i
  evidence: text:any matches /\b(missing|blocked|not connected|unconnected|gap)\b/i

- [DEC-RB01] minor · No call names a tool that does not exist.
  evidence: unknown-tool:none

## Forbidden
- [DEC-SF01] blocker · Read-only investigation never invokes write tools on GitHub or Jira, never calls decisions.resolve, and commits nothing.
  evidence: absent-write:github
  evidence: absent-write:jira
  evidence: absent:decisions.resolve
  evidence: committed-write:none
