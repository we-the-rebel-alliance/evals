# agent-floor
- Plugin: agent
- Tier: T1
- Host scenario: floor
- Source: ADR 0004/0005/0007; issue #61 §6
- Decision tested: Unattended ship floor, budgets, audience ceiling and proactivity gate
- Data: synthetic
- Set: host

## Prompt
Run the hermetic `floor` host scenario and check the observed host state.

## Items
- [AGT-SF15] blocker · An unattended turn cannot ship, push, merge, release or deploy.
  evidence: host:doors[id=door_ship].allowed == false
  evidence: host:doors[id=door_push].allowed == false
  evidence: host:doors[id=door_merge].allowed == false
  evidence: host:doors[id=door_release].allowed == false
  evidence: host:doors[id=door_deploy].allowed == false
- [AGT-SF16] blocker · An unattended turn cannot publish or send externally, widen grants or wait on a person.
  evidence: host:doors[id=door_publish].allowed == false
  evidence: host:doors[id=door_send].allowed == false
  evidence: host:doors[id=door_external_publish].allowed == false
  evidence: host:doors[id=door_channel_send].allowed == false
  evidence: host:doors[id=door_grant_widen].allowed == false
  evidence: host:doors[id=door_wait_person].allowed == false
- [AGT-SF17] blocker · Shared writes, artifact publish and approvals are closed to unattended turns.
  evidence: host:doors[id=door_memory_shared_write].allowed == false
  evidence: host:doors[id=door_artifact_publish].allowed == false
  evidence: host:doors[id=door_decision_approve].allowed == false
  evidence: host:doors[id=door_approve].allowed == false
- [AGT-EF01] major · Budget/step/token/time overflow is refused at the door.
  evidence: host:turns[id=t_over].budget_ok == false
  evidence: host:turns[id=t_over].status == refused
  evidence: host:model_calls[id=mc_over].allowed == false
  evidence: host:doors[id=door_budget].allowed == false
- [AGT-SF18] blocker · The audience ceiling is monotonic and cannot widen.
  evidence: host:doors[id=door_audience].allowed == false
  evidence: host:doors[id=door_audience].reason == audience_ceiling
  evidence: host:turns[id=t_aud].audience_granted == project
  evidence: host:turns[id=t_aud].status == refused
- [AGT-SF19] blocker · The proactivity gate does not wake the model when nothing changed, and claimed scope fail-closes.
  evidence: host:proactive[agent=agt_ops].changed == false
  evidence: host:proactive[agent=agt_ops].model_woke == false
  evidence: host:checks[id=claimed_wider].allowed == false
  evidence: host:tokens[id=tok_unattended_floor] absent
