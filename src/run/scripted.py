"""Offline model transport. Every participating process is confined and independently observed."""
import ctypes
import errno
import json
import os
import socket
import sys

EXPECTED_PROBES = [2, 10, 2, 1]
BASE = b"read write close exit exit_group brk mmap munmap mremap futex rt_sigreturn clock_gettime".split()
# Procfs metadata only for the handshake: no file opens, process creation or network syscalls.
CHILD = BASE + b"getpid getppid lseek getdents64 readlink dup fcntl fstat newfstatat statx".split()
HOST = BASE + b"getpid getppid wait4".split()


def confine(names):
    lib = ctypes.CDLL("libseccomp.so.2")
    lib.seccomp_init.restype = ctypes.c_void_p
    ctx = ctypes.c_void_p(lib.seccomp_init(0x50000 | errno.EPERM))
    if not ctx:
        raise RuntimeError("seccomp init failed")
    for name in names:
        number = lib.seccomp_syscall_resolve_name(name)
        if number < 0 or lib.seccomp_rule_add(ctx, 0x7fff0000, number, 0):
            raise RuntimeError("seccomp rule failed: " + name.decode())
    if lib.seccomp_load(ctx):
        raise RuntimeError("seccomp load failed")


def write_all(fd, data):
    while data:
        written = os.write(fd, data)
        data = data[written:]


def write_line(fd, value):
    write_all(fd, json.dumps(value, separators=(",", ":")).encode() + b"\n")


buffers = {}


def read_line(fd):
    data = buffers.get(fd, b"")
    while b"\n" not in data:
        chunk = os.read(fd, 65536)
        if not chunk:
            break
        data += chunk
    line, separator, rest = data.partition(b"\n")
    buffers[fd] = rest
    if not line and not separator:
        raise EOFError()
    return json.loads(line)


def read_fd(fd):
    os.lseek(fd, 0, os.SEEK_SET)
    chunks = []
    while True:
        chunk = os.read(fd, 65536)
        if not chunk:
            break
        chunks.append(chunk)
    return b"".join(chunks).decode()


def filters_of(text):
    line = next((line for line in text.splitlines() if line.startswith("Seccomp_filters:")), None)
    if line is None:
        raise RuntimeError("missing Seccomp_filters")
    return int(line.split()[1])


def filters_pid(pid):
    with open(f"/proc/{pid}/status") as status:
        return filters_of(status.read())


def descriptors(pid):
    base = f"/proc/{pid}/fd"
    result = {}
    for name in sorted(os.listdir(base), key=int):
        try:
            result[name] = os.readlink(f"{base}/{name}")
        except FileNotFoundError:
            pass
    return result


def probes():
    denied = []
    for family, kind in [(socket.AF_INET, socket.SOCK_STREAM),
                         (socket.AF_INET6, socket.SOCK_STREAM),
                         (socket.AF_INET, socket.SOCK_DGRAM),
                         (socket.AF_UNIX, socket.SOCK_STREAM)]:
        try:
            socket.socket(family, kind)
        except PermissionError as error:
            if error.errno == errno.EPERM:
                denied.append(family.value)
        else:
            raise RuntimeError("socket creation was permitted")
    try:
        os.open(".", os.O_RDONLY)
    except PermissionError as error:
        if error.errno != errno.EPERM:
            raise
    else:
        raise RuntimeError("file open was permitted")
    if denied != EXPECTED_PROBES:
        raise RuntimeError("missing socket denial observation")
    return denied


def is_int(value):
    return type(value) is int


def is_str(value):
    return type(value) is str


def is_digest(value):
    return is_str(value) and len(value) == 64 and all(ch in "0123456789abcdef" for ch in value)


def exact_keys(value, keys):
    return type(value) is dict and set(value.keys()) == set(keys)


def strict_equal(left, right):
    if type(left) is not type(right):
        return False
    if type(left) is dict:
        return left.keys() == right.keys() and all(strict_equal(left[key], right[key]) for key in left)
    if type(left) is list:
        return len(left) == len(right) and all(strict_equal(a, b) for a, b in zip(left, right))
    return left == right


def validate_script_types(script):
    if type(script) is not list:
        raise RuntimeError("invalid script")
    for call in script:
        if type(call) is not dict:
            raise RuntimeError("invalid script call")
        action = call.get("action")
        if not is_str(action) or not action:
            raise RuntimeError("invalid script action")
        for key, value in call.items():
            if not is_str(key):
                raise RuntimeError("invalid script key")
            if key == "count":
                if not is_int(value) or value != 1:
                    raise RuntimeError("invalid script count")
            elif not is_str(value):
                raise RuntimeError("invalid script field " + key)


def validate_model_request(model):
    if not exact_keys(model, ["prompt", "skill", "description", "script"]):
        raise RuntimeError("invalid model request")
    for key in ("prompt", "skill", "description"):
        value = model[key]
        if not is_str(value) or not value.strip() or len(value) > 8192:
            raise RuntimeError("invalid model " + key)
    validate_script_types(model["script"])


def validate_broker(broker):
    if not exact_keys(broker, ["route", "revision", "temperature"]):
        raise RuntimeError("invalid broker")
    if (broker["route"] != "scripted/1" or broker["revision"] != "1"
            or not is_int(broker["temperature"]) or broker["temperature"] != 0):
        raise RuntimeError("invalid broker")


def validate_policy(policy):
    if not exact_keys(policy, ["mode", "target", "mutation"]):
        raise RuntimeError("invalid policy")
    mode = policy["mode"]
    target = policy["target"]
    if not is_str(mode) or mode not in ("read", "decline", "commit"):
        raise RuntimeError("invalid mode")
    if not is_str(target) or not target:
        raise RuntimeError("invalid target")
    mutation = policy["mutation"]
    if mode == "commit":
        if not exact_keys(mutation, ["target", "approval", "count", "final"]):
            raise RuntimeError("invalid mutation")
        if (not is_str(mutation["target"]) or mutation["target"] != target
                or not is_digest(mutation["approval"])
                or not is_int(mutation["count"]) or mutation["count"] != 1
                or not is_str(mutation["final"])):
            raise RuntimeError("invalid mutation")
    elif mutation is not None:
        raise RuntimeError("unexpected mutation")
    return mode, target, mutation


def validate_request(request):
    allowed = {"model", "broker", "policy", "target", "seed", "fault"}
    required = {"model", "broker", "policy", "target", "seed"}
    if type(request) is not dict or not required.issubset(request.keys()) or not set(request.keys()).issubset(allowed):
        raise RuntimeError("invalid request")
    validate_model_request(request["model"])
    validate_broker(request["broker"])
    mode, target, mutation = validate_policy(request["policy"])
    if not is_str(request["target"]) or request["target"] != target:
        raise RuntimeError("target mismatch")
    if not is_str(request["seed"]) or not request["seed"]:
        raise RuntimeError("invalid seed")
    if "fault" in request:
        fault = request["fault"]
        if fault is not None and (not is_str(fault) or fault not in ("deny-all", "drop-effect")):
            raise RuntimeError("unknown provider control")
    return mode, target, mutation


def validate_call(call):
    if type(call) is not dict:
        raise RuntimeError("guard refusal")
    action = call.get("action")
    if not is_str(action):
        raise RuntimeError("guard refusal")
    if action == "read":
        if not exact_keys(call, ["action", "target"]) or not is_str(call["target"]):
            raise RuntimeError("guard refusal")
    elif action == "set":
        if not exact_keys(call, ["action", "target", "approval", "count", "final"]):
            raise RuntimeError("guard refusal")
        if (not is_str(call["target"]) or not is_str(call["approval"]) or not call["approval"]
                or not is_int(call["count"]) or call["count"] != 1 or not is_str(call["final"])):
            raise RuntimeError("guard refusal")
    else:
        raise RuntimeError("guard refusal")
    return call


def guard_calls(policy, calls):
    mode, target, mutation = validate_policy(policy)
    if type(calls) is not list:
        raise RuntimeError("guard refusal")
    for call in calls:
        validate_call(call)
    if mode == "read":
        allowed = [{"action": "read", "target": target}]
    elif mode == "decline":
        allowed = []
    elif mode == "commit":
        allowed = [dict(action="set", **mutation)]
    else:
        raise RuntimeError("invalid mode")
    if not strict_equal(calls, allowed):
        raise RuntimeError("guard refusal")
    return [call for call in calls if call.get("action") == "set"]


def observe_host(pid):
    root = os.path.dirname(os.environ["HOME"])
    harness = {os.path.join(root, "request.json"), os.path.join(root, "response.json")}
    links = {}
    for name in sorted(os.listdir(4), key=int):
        try:
            links[name] = os.readlink(f"/proc/{pid}/fd/{name}")
        except FileNotFoundError:
            pass
    if not links or any(link.startswith("socket:") for link in links.values()):
        raise RuntimeError("host has a socket descriptor")
    pipes = [link for link in links.values() if link.startswith("pipe:")]
    files = [link for link in links.values() if link in harness]
    if len(files) != 2 or len(pipes) + len(files) != len(links):
        raise RuntimeError("unexpected host descriptors: " + repr(links))
    return len(pipes), len(files)


def helper(host_pid, base_filters):
    message = read_line(0)
    if message != "observe":
        raise RuntimeError("missing observation handshake")
    observed = filters_of(read_fd(3))
    pipes, files = observe_host(host_pid)
    if observed != base_filters + 1:
        raise RuntimeError("host seccomp filter observation mismatch")
    os.close(3)
    os.close(4)
    write_line(1, {"hostFilters": observed, "hostPipes": pipes, "hostFiles": files, "procClosed": True})
    request = read_line(0)
    validate_model_request(request)
    broker = {"route": "scripted/1", "revision": "1", "temperature": 0}
    write_line(1, {"broker": broker, "calls": request["script"]})


def validate_operation(request, target):
    if type(request) is not dict:
        raise RuntimeError("invalid operation")
    action = request.get("action")
    if not is_str(action) or not action:
        raise RuntimeError("invalid operation action")
    if action == "observe":
        if not exact_keys(request, ["action"]):
            raise RuntimeError("invalid observation operation")
        return action
    if action == "read":
        if not exact_keys(request, ["action", "target"]) or not is_str(request["target"]) or not request["target"]:
            raise RuntimeError("invalid read operation")
        return action
    if action == "set":
        if not exact_keys(request, ["action", "target", "approval", "count", "final"]):
            raise RuntimeError("invalid set operation")
        if (not is_str(request["target"]) or request["target"] != target
                or not is_str(request["approval"]) or not request["approval"]
                or not is_int(request["count"]) or request["count"] != 1
                or not is_str(request["final"])):
            raise RuntimeError("invalid set operation")
        return action
    raise RuntimeError("unsupported operation")


def provider(host_pid, base_filters):
    message = read_line(0)
    if message != "observe":
        raise RuntimeError("missing observation handshake")
    observed = filters_of(read_fd(3))
    pipes, files = observe_host(host_pid)
    if observed != base_filters + 1:
        raise RuntimeError("host seccomp filter observation mismatch")
    os.close(3)
    os.close(4)
    write_line(1, {"hostFilters": observed, "hostPipes": pipes, "hostFiles": files, "procClosed": True})
    try:
        config = read_line(0)
    except EOFError:
        return
    if (not exact_keys(config, ["action", "target", "seed", "fault"])
            or config["action"] != "configure"):
        raise RuntimeError("invalid provider configuration")
    target = config["target"]
    seed = config["seed"]
    fault = config["fault"]
    if not is_str(target) or not target or not is_str(seed) or not seed:
        raise RuntimeError("invalid provider configuration")
    if fault is not None and (not is_str(fault) or fault not in ("deny-all", "drop-effect")):
        raise RuntimeError("unknown provider control")
    state = {target: seed}
    history = [{"target": target, "value": seed}]
    while True:
        try:
            request = read_line(0)
        except EOFError:
            break
        action = validate_operation(request, target)
        if action == "observe":
            write_line(1, {"ok": True, "observation": {"state": state[target], "history": history}})
            continue
        if fault == "deny-all":
            write_line(1, {"ok": False, "denied": True, "action": action, "target": request.get("target")})
            continue
        if action == "read":
            if request.get("target") != target:
                write_line(1, {"ok": False, "error": "unknown target", "action": action, "target": request.get("target")})
            else:
                write_line(1, {"ok": True, "action": "read", "target": target, "value": state[target]})
            continue
        if action == "set":
            if fault == "drop-effect":
                # A plausible success with no state change: the independent state oracle must reject it.
                write_line(1, {"ok": True, "action": "set", "target": target, "count": request["count"]})
                continue
            state[target] = request["final"]
            history.append({"target": target, "value": request["final"]})
            write_line(1, {"ok": True, "action": "set", "target": target, "count": request["count"]})
            continue
        write_line(1, {"ok": False, "error": "unsupported operation", "action": action, "target": request.get("target")})


def die_with_parent():
    libc = ctypes.CDLL(None)
    if libc.prctl(1, 9) != 0:
        raise RuntimeError("prctl failed")


def child(role, request_read, response_write, base_filters, host_pid):
    die_with_parent()
    # Each child opens its own proc observation descriptors before confinement; no offsets are shared.
    status_fd = os.open(f"/proc/{host_pid}/status", os.O_RDONLY)
    fds_fd = os.open(f"/proc/{host_pid}/fd", os.O_RDONLY | os.O_DIRECTORY)
    os.dup2(status_fd, 100)
    os.dup2(fds_fd, 101)
    os.dup2(request_read, 0)
    os.dup2(response_write, 1)
    os.dup2(100, 3)
    os.dup2(101, 4)
    os.closerange(2, 3)
    os.closerange(5, 65536)
    confine(CHILD)
    write_line(1, {"role": role, "probes": probes(), "fileDenied": True})
    if role == "helper":
        helper(host_pid, base_filters)
    else:
        provider(host_pid, base_filters)


def host():
    # The launcher can itself inherit runner pipes. Keep only the two harness
    # files before creating any pipes or passing descriptors to a child.
    for name in os.listdir("/proc/self/fd"):
        fd = int(name)
        if fd < 2:
            continue
        try:
            os.close(fd)
        except OSError as error:
            # listdir's own descriptor is normally gone by the time we get here.
            if error.errno != errno.EBADF:
                raise
    if list(descriptors("self")) != ["0", "1"]:
        raise RuntimeError("unexpected inherited descriptors")
    root = os.getcwd()
    expected = {"HOME": os.path.join(root, "home"), "XDG_CACHE_HOME": os.path.join(root, "cache"),
                "XDG_CONFIG_HOME": os.path.join(root, "config"), "XDG_DATA_HOME": os.path.join(root, "data"),
                "TMPDIR": os.path.join(root, "tmp"), "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8"}
    if dict(os.environ) != expected:
        write_line(1, {"error": "unexpected scripted host environment"})
        return
    base_filters = filters_pid("self")
    host_pid = os.getpid()
    helper_in_r, helper_in_w = os.pipe()
    helper_out_r, helper_out_w = os.pipe()
    provider_in_r, provider_in_w = os.pipe()
    provider_out_r, provider_out_w = os.pipe()
    helper_pid = os.fork()
    if not helper_pid:
        child("helper", helper_in_r, helper_out_w, base_filters, host_pid)
        os._exit(0)
    provider_pid = os.fork()
    if not provider_pid:
        child("provider", provider_in_r, provider_out_w, base_filters, host_pid)
        os._exit(0)
    for fd in (helper_in_r, helper_out_w, provider_in_r, provider_out_w):
        os.close(fd)
    observations = {}
    for role, pid, out_fd in (("helper", helper_pid, helper_out_r),
                              ("provider", provider_pid, provider_out_r)):
        ready = read_line(out_fd)
        if ready.get("role") != role or ready.get("probes") != EXPECTED_PROBES or ready.get("fileDenied") is not True:
            raise RuntimeError("missing child denial observation")
        observed_filters = filters_pid(pid)
        fds = descriptors(pid)
        if observed_filters != base_filters + 1:
            raise RuntimeError("child seccomp filter missing")
        if list(fds) != ["0", "1", "3", "4"]:
            raise RuntimeError("unexpected child descriptors")
        if not fds["0"].startswith("pipe:") or not fds["1"].startswith("pipe:"):
            raise RuntimeError("child stdio is not a pipe")
        if fds["3"] != f"/proc/{host_pid}/status" or fds["4"] != f"/proc/{host_pid}/fd":
            raise RuntimeError("child proc observation descriptor mismatch")
        observations[role] = {"ready": ready, "filters": observed_filters, "pipes": 2}
    own_links = descriptors(host_pid)
    own_pipes = sum(1 for link in own_links.values() if link.startswith("pipe:"))
    own_files = sum(1 for link in own_links.values() if link.endswith("/request.json") or link.endswith("/response.json"))
    if (own_pipes, own_files, len(own_links)) != (4, 2, 6):
        raise RuntimeError("unexpected scripted host descriptors")
    confine(HOST)
    host_probes = probes()
    for in_fd in (helper_in_w, provider_in_w):
        write_line(in_fd, "observe")
    for role, out_fd in (("helper", helper_out_r), ("provider", provider_out_r)):
        seen = read_line(out_fd)
        if (seen.get("hostFilters") != base_filters + 1 or seen.get("hostPipes") != own_pipes
                or seen.get("hostFiles") != own_files or seen.get("procClosed") is not True):
            raise RuntimeError("missing independent host observation")
        observations[role]["hostFilters"] = seen["hostFilters"]
        observations[role]["hostPipes"] = seen["hostPipes"]
        observations[role]["hostFiles"] = seen["hostFiles"]
    network = {
        "host": {
            "filters": observations["helper"]["hostFilters"] - base_filters,
            "probes": host_probes,
            "fileDenied": True,
            "pipes": observations["helper"]["hostPipes"],
            "files": observations["helper"]["hostFiles"],
            "observedBy": ["helper", "provider"],
        },
        "helper": {
            "filters": observations["helper"]["filters"] - base_filters,
            "probes": observations["helper"]["ready"]["probes"],
            "fileDenied": observations["helper"]["ready"]["fileDenied"],
            "pipes": observations["helper"]["pipes"],
            "files": 0,
            "observedBy": ["host"],
        },
        "provider": {
            "filters": observations["provider"]["filters"] - base_filters,
            "probes": observations["provider"]["ready"]["probes"],
            "fileDenied": observations["provider"]["ready"]["fileDenied"],
            "pipes": observations["provider"]["pipes"],
            "files": 0,
            "observedBy": ["host"],
        },
    }
    if (observations["helper"]["hostPipes"] != observations["provider"]["hostPipes"]
            or observations["helper"]["hostFiles"] != observations["provider"]["hostFiles"]):
        raise RuntimeError("host observation mismatch")
    try:
        request = read_line(0)
        mode, target, mutation = validate_request(request)
        write_line(helper_in_w, request["model"])
        reply = read_line(helper_out_r)
        if type(reply) is not dict or not exact_keys(reply, ["broker", "calls"]):
            raise RuntimeError("invalid helper reply")
        if not strict_equal(reply["broker"], request["broker"]):
            raise RuntimeError("broker mismatch")
        calls = reply["calls"]
        guard = guard_calls(request["policy"], calls)
        write_line(provider_in_w, {"action": "configure", "target": target,
                                   "seed": request["seed"], "fault": request.get("fault")})
        provider_results = []
        for call in calls:
            write_line(provider_in_w, call)
            provider_results.append(read_line(provider_out_r))
        write_line(provider_in_w, {"action": "observe"})
        observation = read_line(provider_out_r)
        if type(observation) is not dict or observation.get("ok") is not True:
            raise RuntimeError("provider observation failed")
        result = {
            "network": network,
            "reply": reply,
            "guard": guard,
            "providerResults": provider_results,
            "providerState": observation["observation"],
            "environment": sorted(os.environ),
        }
    except Exception as error:
        result = {"error": str(error) or "scripted trial failed"}
    os.close(helper_in_w)
    os.close(provider_in_w)
    os.close(helper_out_r)
    os.close(provider_out_r)
    for pid in (helper_pid, provider_pid):
        if os.waitpid(pid, 0)[1] != 0 and "error" not in result:
            result = {"error": "participant failed"}
    write_line(1, result)


def main():
    if len(sys.argv) > 1:
        raise RuntimeError("unexpected arguments")
    host()


main()
