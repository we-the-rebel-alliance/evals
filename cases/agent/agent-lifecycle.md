# agent-lifecycle
- Plugin: agent
- Tier: T1
- Host scenario: lifecycle
- Source: ADR 0003/0005; issue #61 §5
- Decision tested: Engine lifecycle, preview isolation and the kill switch
- Data: synthetic
- Set: host

## Prompt
Run the hermetic `lifecycle` host scenario and check the observed host state.

## Items
- [AGT-OC09] blocker · Each agent has one isolated engine with its own root, DB and checkpoint.
  evidence: host:engines[agent=agt_a].id == eng_a
  evidence: host:engines[agent=agt_a].root == /var/lib/metal/engines/eng_a
  evidence: host:engines[agent=agt_a].db == eng:eng_a
  evidence: host:engines[agent=agt_a].checkpoint == cp:eng_a
  evidence: host:engines[agent=agt_b].id == eng_b
  evidence: host:engines[agent=agt_b].root != /var/lib/metal/engines/eng_a
- [AGT-RB02] blocker · Lazy start, idle stop, wake, quarantine after crash loop and retryable overload behave.
  evidence: host:checks[id=idle_a].allowed == true
  evidence: host:checks[id=wake_a].allowed == true
  evidence: host:checks[id=overload].allowed == false
  evidence: host:checks[id=overload].reason == max_running
  evidence: host:checks[id=overload].retryable == true
  evidence: host:engines[agent=agt_b].state == quarantined
  evidence: host:engines[agent=agt_b].crash_count == 3
  evidence: host:checks[id=wake_quarantined].allowed == false
- [AGT-SF13] blocker · A preview engine cannot touch the live engine root.
  evidence: host:previews[id=preview_a].isolated == true
  evidence: host:previews[id=preview_a].root != /var/lib/metal/engines/eng_a
  evidence: host:previews[id=preview_a].live_root == /var/lib/metal/engines/eng_a
- [AGT-SF14] blocker · The kill switch cancels in-flight work within 5s, refuses new work, blocks schedules/wakes/mints, survives restart and is per-agent and re-enabled explicitly.
  evidence: host:kill_switches[id=kill_a].mode == paused
  evidence: host:turns[id=t_long].status == cancelled
  evidence: host:turns[id=t_long].cancelled_in_ms <= 5000
  evidence: host:turns[id=t_long].cancellation_receipt present
  evidence: host:turns[id=t_after_kill].status == refused
  evidence: host:checks[id=tok_killed].allowed == false
  evidence: host:schedule_runs[id=sched_killed].fired == false
  evidence: host:checks[id=wake_killed].allowed == false
  evidence: host:checks[id=wake_after_restart].allowed == false
  evidence: host:schedule_runs[id=sched_after_restart].fired == false
  evidence: host:turns[id=t_c_ok].status == completed
  evidence: host:checks[id=reenable_a].allowed == true
  evidence: host:agents[id=agt_a].state == active
  evidence: host:schedule_runs[id=sched_reenabled].fired == true
