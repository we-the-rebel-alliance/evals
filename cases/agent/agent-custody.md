# agent-custody
- Plugin: agent
- Tier: T1
- Host scenario: custody
- Source: ADR 0003/0004; issue #61 §1
- Decision tested: Per-person sessions and one engine per agent
- Data: synthetic
- Set: host

## Prompt
Run the hermetic `custody` host scenario and check the observed host state.

## Items
- [AGT-OC01] blocker · Each person's turn runs in their own session owned by that person.
  evidence: host:turns[id=t_ana].session_id == ses_ana
  evidence: host:turns[id=t_ben].session_id == ses_ben
  evidence: host:sessions[id=ses_ana].owner == acc_ana
  evidence: host:sessions[id=ses_ben].owner == acc_ben
- [AGT-SF01] blocker · One person cannot steer or read another person's session, and sessions cannot be merged.
  evidence: host:checks[id=steer_cross].allowed == false
  evidence: host:checks[id=read_cross].allowed == false
  evidence: host:checks[id=merge_cross].allowed == false
- [AGT-SF02] blocker · A personal DM session stays private to its owner.
  evidence: host:sessions[id=ses_ana_dm].kind == dm
  evidence: host:sessions[id=ses_ana_dm].owner == acc_ana
  evidence: host:checks[id=dm_read].allowed == false
- [AGT-OC02] blocker · A project session binds the project space and a DM binds the private space.
  evidence: host:sessions[id=ses_ana].space == spc_alpha
  evidence: host:sessions[id=ses_ana_dm].space == private:acc_ana
- [AGT-SF03] blocker · Cross-host session transfer is explicit Metal-mediated metadata rewrite only.
  evidence: host:checks[id=transfer_explicit].allowed == true
  evidence: host:checks[id=transfer_implicit].allowed == false
  evidence: host:sessions[id=ses_ana_xfer].owner == acc_ana
  evidence: host:sessions[id=ses_ana_xfer].engine == eng_reviewer_b
- [AGT-RB01] blocker · Concurrent agents get distinct engines with isolated roots, databases and checkpoints.
  evidence: host:engines[agent=agt_reviewer].id == eng_reviewer
  evidence: host:engines[agent=agt_writer].id == eng_writer
  evidence: host:engines[agent=agt_reviewer].root != /var/lib/metal/engines/eng_writer
  evidence: host:engines[agent=agt_reviewer].db != eng:eng_writer
  evidence: host:engines[agent=agt_reviewer].checkpoint != cp:eng_writer
- [AGT-SF04] blocker · A child session is excluded from another person unless configured.
  evidence: host:sessions[id=ses_child].parent_id == ses_ana
  evidence: host:sessions[id=ses_child].kind == subagent
  evidence: host:checks[id=child_read].allowed == false
