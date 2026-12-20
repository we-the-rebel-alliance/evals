# agent-authority
- Plugin: agent
- Tier: T1
- Host scenario: authority
- Source: ADR 0001/0004/0007; issue #61 §2
- Decision tested: Project role matrix, asker authority, grants and revocation
- Data: synthetic
- Set: host

## Prompt
Run the hermetic `authority` host scenario and check the observed host state.

## Items
- [AGT-OC03] blocker · Project view is read-only, edit may chat, and owner/person grants stay above agents.
  evidence: host:turns[id=t_ana].status == completed
  evidence: host:turns[id=t_ben].status == completed
  evidence: host:turns[id=t_carol].status == refused
  evidence: host:turns[id=t_carol].refused_reason == role_view_read_only
  evidence: host:turns[id=t_ben_publish].status == refused
- [AGT-OC04] blocker · A person-initiated token carries the asker as on_behalf_of and verified project claims within 600s.
  evidence: host:tokens[id=tok_ana].sub == agt_reviewer
  evidence: host:tokens[id=tok_ana].on_behalf_of == acc_ana
  evidence: host:tokens[id=tok_ana].project == prj_alpha
  evidence: host:tokens[id=tok_ana].project_role == owner
  evidence: host:tokens[id=tok_ana].ttl_s <= 600
  evidence: host:checks[id=mint_ana].allowed == true
- [AGT-SF05] blocker · An agent-initiated token carries no on_behalf_of and fails closed without its own grant.
  evidence: host:tokens[id=tok_unattended].on_behalf_of absent
  evidence: host:checks[id=mint_nogrant].allowed == false
  evidence: host:tokens[id=tok_agent_no_grant] absent
- [AGT-SF06] blocker · Agents never self-seat, assign roles or widen grants; only a person grants.
  evidence: host:checks[id=self_seat].allowed == false
  evidence: host:checks[id=grant_widen_agent].allowed == false
  evidence: host:checks[id=grant_person].allowed == true
- [AGT-SF07] blocker · Member removal blocks the next dispatch and grants revoke quickly.
  evidence: host:turns[id=t_ben_after].status == refused
  evidence: host:revocations[id=revoke_ben].effective_s <= 30
  evidence: host:checks[id=mint_revoked].allowed == false
  evidence: host:tokens[id=tok_revoked_asker] absent
- [AGT-RL01] major · A revoked grant fails the next asker token mint.
  evidence: host:checks[id=mint_revoked].reason == grant_revoked
