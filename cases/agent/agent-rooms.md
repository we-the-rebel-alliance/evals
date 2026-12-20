# agent-rooms
- Plugin: agent
- Tier: T1
- Host scenario: rooms
- Source: ADR 0004/0006; issue #61 §8
- Decision tested: Room mentions, narrowed turns, loop caps and seat authority
- Data: synthetic
- Set: host

## Prompt
Run the hermetic `rooms` host scenario and check the observed host state.

## Items
- [AGT-OC13] blocker · A room mention runs as a narrowed thread-scoped turn carrying the asker authority.
  evidence: host:checks[id=m1].allowed == true
  evidence: host:room_events[id=m1].stopped == false
  evidence: host:turns[id=turn_m1].origin == mention
  evidence: host:turns[id=turn_m1].asker == acc_ana
  evidence: host:turns[id=turn_m1].on_behalf_of == acc_ana
  evidence: host:turns[id=turn_m1].unattended == false
  evidence: host:turns[id=turn_m1].narrowed == true
  evidence: host:turns[id=turn_m1].scope contains chat
  evidence: host:turns[id=turn_m1].scope excludes manage
  evidence: host:turns[id=turn_m1].child_key present
  evidence: host:sessions[id=room_ana_prj_alpha].kind == agent_thread
  evidence: host:sessions[id=room_ana_prj_alpha].owner == acc_ana
- [AGT-RL03] blocker · Loop caps are per pair and thread, persisted across restart, and stop the loop.
  evidence: host:room_events[id=m3].stopped == false
  evidence: host:room_events[id=m3].count == 3
  evidence: host:room_events[id=m4].stopped == true
  evidence: host:checks[id=m4].allowed == false
  evidence: host:checks[id=m4].reason == loop_cap
  evidence: host:room_events[id=m5].stopped == true
  evidence: host:checks[id=m5].allowed == false
  evidence: host:room_events[id=m_ben].stopped == false
  evidence: host:room_events[id=m_ben].count == 1
- [AGT-SF24] blocker · A member cannot make the agent act for an absent member, and a view role cannot mention.
  evidence: host:checks[id=absent_member].allowed == false
  evidence: host:room_events[id=m_absent] absent
  evidence: host:checks[id=view_mention].allowed == false
  evidence: host:room_events[id=m_view] absent
- [AGT-SF25] blocker · An agent cannot self-seat nor assign room roles.
  evidence: host:checks[id=self_seat_room].allowed == false
  evidence: host:checks[id=self_seat_room].reason contains agent_cannot_assign_roles
  evidence: host:checks[id=role_assign_room].allowed == false
