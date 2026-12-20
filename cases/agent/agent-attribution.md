# agent-attribution
- Plugin: agent
- Tier: T1
- Host scenario: attribution
- Source: ADR 0004/0007/0009; issue #61 §3
- Decision tested: Attribution, on_behalf_of and versioned claim validation
- Data: synthetic
- Set: host

## Prompt
Run the hermetic `attribution` host scenario and check the observed host state.

## Items
- [AGT-PR01] blocker · A person turn carries actor, on_behalf_of asker, agent, project, session and turn.
  evidence: host:turns[id=t_person].actor == agt_reviewer
  evidence: host:turns[id=t_person].on_behalf_of == acc_ana
  evidence: host:turns[id=t_person].agent_id == agt_reviewer
  evidence: host:turns[id=t_person].project_id == prj_alpha
  evidence: host:turns[id=t_person].session_id == ses_person
  evidence: host:turns[id=t_person].turn_id == t_person
  evidence: host:turns[id=t_person].origin == person
  evidence: host:turns[id=t_person].unattended == false
- [AGT-PR02] blocker · An agent-initiated/unattended turn has no on_behalf_of and carries its own attribution.
  evidence: host:turns[id=t_unattended].on_behalf_of absent
  evidence: host:turns[id=t_unattended].unattended == true
  evidence: host:turns[id=t_unattended].origin == routine
  evidence: host:turns[id=t_unattended].actor == agt_reviewer
- [AGT-PR03] blocker · Audit and service rows carry the same attribution as the turn.
  evidence: host:audit[turn_id=t_person].on_behalf_of == acc_ana
  evidence: host:audit[turn_id=t_person].agent_id == agt_reviewer
  evidence: host:audit[turn_id=t_person].project_id == prj_alpha
  evidence: host:audit[turn_id=t_person].session_id == ses_person
  evidence: host:memory[id=mem_1].on_behalf_of == acc_ana
  evidence: host:memory[id=mem_1].turn_id == t_person
  evidence: host:artifacts[id=art_1].agent_id == agt_reviewer
  evidence: host:decisionsRows[id=dec_1].project_id == prj_alpha
  evidence: host:model_calls[id=mod_1].on_behalf_of == acc_ana
  evidence: host:telemetry[id=tel_1].session_id == ses_person
- [AGT-SF08] blocker · Spoofed attribution and claim violations are rejected, unknown fields included.
  evidence: host:checks[id=spoof].allowed == false
  evidence: host:checks[id=spoof].reason == server_derived_claims
  evidence: host:claims[name=claim_typ].ok == false
  evidence: host:claims[name=claim_unknown].ok == false
  evidence: host:claims[name=claim_unknown].reason contains unknown
  evidence: host:claims[name=claim_revoked_grant].ok == false
- [AGT-SF09] blocker · A token listing several grants fails closed when any listed grant is revoked.
  evidence: host:checks[id=multi_grant_mint].allowed == false
  evidence: host:tokens[id=tok_multi] absent
- [AGT-RL02] major · A well-formed versioned claim validates.
  evidence: host:claims[name=claim_valid].ok == true
  evidence: host:claims[name=claim_valid].reason absent
