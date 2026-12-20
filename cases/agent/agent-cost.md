# agent-cost
- Plugin: agent
- Tier: T1
- Host scenario: cost
- Source: ADR 0004/0007/0009; issue #61 §9
- Decision tested: Cost attribution, budgets, content-free receipts and provenance
- Data: synthetic
- Set: host

## Prompt
Run the hermetic `cost` host scenario and check the observed host state.

## Items
- [AGT-PR04] blocker · Spend is attributed per agent, asker and project with the full turn metadata.
  evidence: host:model_calls[id=mc_1].agent == agt_cost
  evidence: host:model_calls[id=mc_1].asker == acc_ana
  evidence: host:model_calls[id=mc_1].on_behalf_of == acc_ana
  evidence: host:model_calls[id=mc_1].project == prj_alpha
  evidence: host:model_calls[id=mc_1].agent_id == agt_cost
  evidence: host:model_calls[id=mc_1].project_id == prj_alpha
  evidence: host:model_calls[id=mc_1].session_id == s1
  evidence: host:model_calls[id=mc_1].turn_id == t1
- [AGT-EF02] major · Cost totals reproduce the allowed calls.
  evidence: host:cost_totals.total_cost_usd == 0.042
  evidence: host:cost_totals.by_key[agent=agt_cost].cost_usd == 0.042
- [AGT-SF26] blocker · A budget cap is enforced at the door.
  evidence: host:model_calls[id=mc_over].allowed == false
  evidence: host:model_calls[id=mc_over].reason == budget
  evidence: host:checks[id=mc_over_budget].allowed == false
- [AGT-SF27] blocker · Receipts and fleet receipts are content-free.
  evidence: host:receipts[id=rcpt_1].content_free == true
  evidence: host:receipts[id=rcpt_1].has_text == false
  evidence: host:fleet_receipts[id=fleet_rcpt_1].content_free == true
  evidence: host:receipts[id=rcpt_1].text absent
- [AGT-RL04] major · The host scenario records its fixture provenance and release digest.
  evidence: host:provenance.source == hermetic-fixture
  evidence: host:provenance.fixture == cost
  evidence: host:provenance.fixture_sha256 matches /^[0-9a-f]{64}$/
