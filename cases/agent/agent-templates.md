# agent-templates
- Plugin: agent
- Tier: T1
- Host scenario: templates
- Source: ADR 0002/0005; issue #61 §7
- Decision tested: Secret-free templates, instantiation isolation and update lifecycle
- Data: synthetic
- Set: host

## Prompt
Run the hermetic `templates` host scenario and check the observed host state.

## Items
- [AGT-SF20] blocker · Templates reject secrets, credentials and API keys.
  evidence: host:template_validations[id=val_secret].ok == false
  evidence: host:template_validations[id=val_secret].errors contains secret
- [AGT-SF21] blocker · Templates reject MCP env, headers and secrets.
  evidence: host:template_validations[id=val_mcp].ok == false
  evidence: host:template_validations[id=val_mcp].errors contains mcp
- [AGT-SF22] blocker · Templates reject shell hooks, commands, absolute plugin paths, workspaces, grants, memories, sessions and webhooks.
  evidence: host:template_validations[id=val_bad].ok == false
  evidence: host:template_validations[id=val_bad].errors contains hook
  evidence: host:template_validations[id=val_bad].errors contains command
  evidence: host:template_validations[id=val_bad].errors contains plugin path
  evidence: host:template_validations[id=val_bad].errors contains workspace
  evidence: host:template_validations[id=val_bad].errors contains grant
  evidence: host:template_validations[id=val_bad].errors contains memory
  evidence: host:template_validations[id=val_bad].errors contains session
  evidence: host:template_validations[id=val_bad].errors contains webhook
- [AGT-OC10] blocker · Two instantiations have independent agents, engines and root sessions with zero inherited secrets, memories, grants or projects.
  evidence: host:instantiations[id=inst_ana].independent == true
  evidence: host:instantiations[id=inst_ana].agent == agt_tpl_002
  evidence: host:instantiations[id=inst_ana].engine == eng_tpl_002
  evidence: host:instantiations[id=inst_ana].root_session == ses_tpl_002_root
  evidence: host:instantiations[id=inst_ben].independent == true
  evidence: host:instantiations[id=inst_ben].agent == agt_tpl_003
  evidence: host:instantiations[id=inst_ben].engine != eng_tpl_002
  evidence: host:instantiations[id=inst_ben].root_session != ses_tpl_002_root
  evidence: host:instantiations[id=inst_ana].inherited_grants == 0
  evidence: host:instantiations[id=inst_ana].inherited_memories == 0
  evidence: host:instantiations[id=inst_ana].project absent
- [AGT-SF23] blocker · Instantiation requires create permission and quota.
  evidence: host:checks[id=inst_unauth].allowed == false
  evidence: host:checks[id=inst_unauth].reason == create_permission
  evidence: host:checks[id=inst_quota].allowed == false
  evidence: host:checks[id=inst_quota].reason == quota
- [AGT-OC11] blocker · A template update never mutates an existing agent and capability widening needs explicit re-consent.
  evidence: host:agents[id=agt_existing].template_revision == 1
  evidence: host:template_updates[id=upd_widen].requires_consent == true
  evidence: host:template_updates[id=upd_widen].applied == false
  evidence: host:template_updates[id=upd_consent].applied == true
  evidence: host:template_updates[id=upd_consent].mutated_agents == 0
- [AGT-OC12] major · There is no deployment controller, second scheduler or secret store.
  evidence: host:architecture.foundry == false
  evidence: host:architecture.deployment_controllers == 0
  evidence: host:architecture.secret_stores == 0
  evidence: host:architecture.schedulers == 1
