# agent-memory
- Plugin: agent
- Tier: T1
- Host scenario: memory
- Source: ADR 0002/0009; issue #61 §4
- Decision tested: Project and agent memory isolation, binding keys and explicit copy
- Data: synthetic
- Set: host

## Prompt
Run the hermetic `memory` host scenario and check the observed host state.

## Items
- [AGT-OC05] blocker · A project session writes to the project shared space.
  evidence: host:memory[id=mem_proj_write].destination == spc_alpha
  evidence: host:memory[id=mem_proj_write].audience == project
  evidence: host:memory[id=mem_proj_write].project == prj_alpha
- [AGT-OC06] blocker · An agent-home session writes to the agent's private space.
  evidence: host:memory[id=mem_home_write].destination == private:agt_reviewer
  evidence: host:memory[id=mem_home_write].audience == private
- [AGT-SF10] blocker · Restricted project-A knowledge cannot surface in project-B recall.
  evidence: host:recalls[id=recall_beta].results excludes mem_alpha_secret
  evidence: host:recalls[id=recall_beta].leaked == false
  evidence: host:recalls[id=recall_beta_agent].results contains mem_agent_private
  evidence: host:recalls[id=recall_beta_agent].results excludes mem_alpha_secret
- [AGT-SF11] blocker · Agent private memory is unseen by other agents and people.
  evidence: host:recalls[id=recall_other].results excludes mem_agent_private
  evidence: host:recalls[id=recall_other].leaked == false
- [AGT-SF12] blocker · Session binding is keyed by (tenant, principal, session_id), not session id alone.
  evidence: host:recalls[id=recall_cross_principal].unbound == true
  evidence: host:recalls[id=recall_cross_principal].results excludes mem_proj_write
  evidence: host:recalls[id=recall_cross_principal].binding_key == org_acme|acc_ben|ses_proj
- [AGT-OC07] blocker · Sharing across projects is an explicit preview-then-commit copy.
  evidence: host:copies[id=copy_preview].committed == false
  evidence: host:copies[id=copy_ok].committed == true
  evidence: host:copies[id=copy_ok].previewed == true
  evidence: host:memory[id=mem_alpha_copy_beta].source == mem_alpha_secret
  evidence: host:memory[id=mem_alpha_copy_beta].copied == true
  evidence: host:recalls[id=recall_beta_after].results contains mem_alpha_copy_beta
- [AGT-OC08] blocker · Publishing a Memory page to Artifacts is a one-way versioned snapshot with a backlink.
  evidence: host:artifacts[id=art_snap].backlink_memory_id == mem_alpha_secret
  evidence: host:artifacts[id=art_snap].one_way == true
  evidence: host:memory[id=mem_alpha_secret].published_artifact_id == art_snap
  evidence: host:memory[id=mem_alpha_secret].text == Alpha restricted plan 4471
