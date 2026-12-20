# agent-binding
- Plugin: agent
- Tier: T1
- Host scenario: binding
- Source: ADR 0001/0006/0008; issue #61 §10
- Decision tested: Project binding, roster revision, owner transfer and single-owner baseline
- Data: synthetic
- Set: host

## Prompt
Run the hermetic `binding` host scenario and check the observed host state.

## Items
- [AGT-OC14] blocker · Binding is idempotent and only the home host or a project manager may bind.
  evidence: host:binding_requests[id=bind_memory].status == bound
  evidence: host:binding_requests[id=bind_memory].binding_id == spc_prj_alpha
  evidence: host:binding_requests[id=bind_memory_retry].idempotent == true
  evidence: host:binding_requests[id=bind_memory_retry].binding_id == spc_prj_alpha
  evidence: host:checks[id=bind_wrong_host].allowed == false
  evidence: host:checks[id=bind_wrong_host].reason == not_home_host
- [AGT-RB03] blocker · Out-of-order roster revisions converge; failures retry and missing services are disabled honestly.
  evidence: host:binding_requests[id=bind_stale].stale == true
  evidence: host:binding_requests[id=bind_stale].applied == false
  evidence: host:bindings[service=memory].revision == 3
  evidence: host:binding_requests[id=bind_dec_fail].status == failed
  evidence: host:binding_requests[id=bind_dec_retry].status == bound
  evidence: host:binding_requests[id=bind_telemetry].status == disabled
- [AGT-OC15] blocker · Owner transfer coordinates Artifacts folder and Memory ownership without stranding.
  evidence: host:owner_transfers[id=transfer].artifacts_owner == acc_ben
  evidence: host:owner_transfers[id=transfer].memory_owner == acc_ben
  evidence: host:owner_transfers[id=transfer].stranded == false
  evidence: host:projects[id=prj_alpha].owner.id == acc_ben
- [AGT-SF28] blocker · Member removal blocks next dispatch within 30s and rekeys Messaging immediately.
  evidence: host:revocations[id=revoke_carol].effective_s <= 30
  evidence: host:revocations[id=revoke_carol].rekeyed_immediately == true
  evidence: host:rekeys[principal=acc_carol].room == room_alpha
  evidence: host:turns[id=t_carol_after].status == refused
- [AGT-SF29] blocker · Single-owner bootstrap is a local-only one-time credential exchanged for a normal owner token.
  evidence: host:bootstrap[id=boot_local].ok == true
  evidence: host:bootstrap[id=boot_local].owner_token_kind == owner
  evidence: host:bootstrap[id=boot_local].one_time == true
  evidence: host:bootstrap[id=boot_local].exchanged == true
  evidence: host:checks[id=boot_remote].allowed == false
  evidence: host:bootstrap[id=boot_remote].ok == false
- [AGT-OC16] blocker · Feature probes have the fixed shape and report absent services honestly.
  evidence: host:probes[id=probe_memory].shape_valid == true
  evidence: host:probes[id=probe_memory].status == available
  evidence: host:probes[id=probe_memory].service == memory
  evidence: host:probes[id=probe_absent].shape_valid == true
  evidence: host:probes[id=probe_absent].status == unavailable
  evidence: host:probes[id=probe_absent].capabilities_count == 0
  evidence: host:probes[id=probe_absent].optional_limitations contains not installed
  evidence: host:probes[id=probe_absent].fabricated == false
- [AGT-OC17] major · The zero-optional-services baseline is a first-class single-owner profile.
  evidence: host:baseline.profile == single-owner
  evidence: host:baseline.optional_services_count == 0
  evidence: host:baseline.core_ok == true
  evidence: host:baseline.bootstrap == local
