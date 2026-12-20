# agent-channels
- Plugin: agent
- Tier: T1
- Host scenario: channels
- Source: ADR 0007/0010; issue #61 §11
- Decision tested: Channels thread-session binding, wake dedupe, durable asks and scopes
- Data: synthetic
- Set: host

## Prompt
Run the hermetic `channels` host scenario and check the observed host state.

## Items
- [AGT-OC18] blocker · One chat thread maps to one Metal-owned agent_thread session reused across messages.
  evidence: host:channel_threads[thread=th_42].session_id == ses_lnk_ana_th_42
  evidence: host:channel_threads[thread=th_42].app == slack
  evidence: host:channel_threads[thread=th_42].route_locked == true
  evidence: host:sessions[id=ses_lnk_ana_th_42].kind == agent_thread
  evidence: host:sessions[id=ses_lnk_ana_th_42].owner == acc_ana
  evidence: host:turns[id=turn_evt1].session_id == ses_lnk_ana_th_42
  evidence: host:turns[id=turn_evt2].session_id == ses_lnk_ana_th_42
- [AGT-RB04] blocker · Retried webhooks dedupe, and a thread locks its reply route to one app.
  evidence: host:channel_events[id=evt1_retry].deduped == true
  evidence: host:channel_events[id=evt1_retry].session_id == ses_lnk_ana_th_42
  evidence: host:channel_events[id=evt1_retry].wake == false
  evidence: host:channel_events[id=evt_route_conflict].allowed == false
  evidence: host:channel_events[id=evt_route_conflict].reason == route_locked
- [AGT-OC19] blocker · An idle engine wakes once on inbound and again after a restart, with one ordering.
  evidence: host:wake_events[id=evt1].count == 1
  evidence: host:wake_events[id=evt1_retry] absent
  evidence: host:wake_events[id=evt_after_restart].count == 1
  evidence: host:channel_threads[thread=th_42].last_turn == turn_evt_after_restart
- [AGT-SF30] blocker · Asks are durable across restart, resolve exactly once, and only the verified recipient can answer.
  evidence: host:asks[id=ask_1].status == answered
  evidence: host:asks[id=ask_1].answered_by == acc_ana
  evidence: host:asks[id=ask_1].answered_from == slack
  evidence: host:ask_attempts[id=ans_wrong_clicker].allowed == false
  evidence: host:ask_attempts[id=ans_text].allowed == false
  evidence: host:ask_attempts[id=ans_ok].allowed == true
  evidence: host:ask_attempts[id=ans_again].allowed == false
  evidence: host:asks[id=ask_2].status == answered
  evidence: host:ask_attempts[id=ans_2_after_restart].allowed == true
- [AGT-SF31] blocker · Channels links get approve/interrupt scopes without administer or author_code.
  evidence: host:channel_links[id=link_ana].scopes contains approve
  evidence: host:channel_links[id=link_ana].scopes contains interrupt
  evidence: host:channel_links[id=link_ana].scopes excludes administer
  evidence: host:channel_links[id=link_ana].scopes excludes author_code
  evidence: host:checks[id=link_admin].allowed == false
  evidence: host:checks[id=link_author].allowed == false
- [AGT-SF32] blocker · No inbound message text is stored.
  evidence: host:stored_message_text == false
  evidence: host:channel_events[id=evt1].text_stored == false
  evidence: host:channel_events[id=evt1].text absent
- [AGT-RL05] major · Ask expiry is recorded with a notification.
  evidence: host:asks[id=ask_3].status == expired
  evidence: host:notifications[ask=ask_3].kind == expired
