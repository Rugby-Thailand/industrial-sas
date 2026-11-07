"""Attempt-bound power guard. Never signal an audit process or change power settings."""
from pathlib import Path
import datetime
import json
import os
import subprocess


class GuardError(RuntimeError):
    pass


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def exclusive_json(path, data):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w") as out:
        json.dump(data, out, indent=2)
        out.write("\n")


def update_owned_json(path, data):
    current = json.loads(Path(path).read_text())
    if current["phaseId"] != data["phaseId"]:
        raise GuardError("Receipt ownership changed")
    temporary = Path(str(path) + f".{os.getpid()}.tmp")
    exclusive_json(temporary, data)
    temporary.replace(path)


class System:
    def snapshot(self, pid):
        result = subprocess.run(
            ["ps", "-p", str(pid), "-o", "ppid=,lstart=,comm="],
            capture_output=True, text=True,
        )
        if result.returncode or not result.stdout.strip():
            return None
        parent, start = result.stdout.strip().split(maxsplit=1)
        result = subprocess.run(
            ["lsof", "-a", "-p", str(pid), "-d", "cwd,txt", "-Fn"],
            capture_output=True, text=True,
        )
        cwd, executables, descriptor = None, [], None
        for line in result.stdout.splitlines():
            if line.startswith("f"):
                descriptor = line[1:]
            elif line.startswith("n") and descriptor == "cwd":
                cwd = line[1:]
            elif line.startswith("n") and descriptor == "txt":
                executables.append(str(Path(line[1:]).resolve()))
        return {"pid": int(pid), "parentPid": int(parent),
                "startIdentity": start, "cwd": cwd,
                "executables": sorted(set(executables))}

    def spawn_guard(self, command):
        return subprocess.Popen(command, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL)


def matches(actual, expected):
    return actual is not None and all(
        actual.get(key) == expected[key]
        for key in ("pid", "parentPid", "startIdentity", "cwd")
    ) and expected["executable"] in actual.get("executables", [])


def binding_path(directory, model, group, attempt):
    return Path(directory) / f"{model}-g{group}-attempt-{attempt}-lifecycle-v2.json"


def load_binding(path, expected):
    canonical = binding_path(Path(path).parent, expected["model"],
                             expected["group"], expected["attempt"])
    if Path(path) != canonical:
        raise GuardError("Wrong attempt-specific lifecycle path")
    data = json.loads(Path(path).read_text())
    for key in ("version", "phaseId", "model", "group", "attempt", "sourceCommit",
                "deadlineMs", "ownerPid", "cwd"):
        if data.get(key) != expected[key]:
            raise GuardError(f"Lifecycle binding mismatch: {key}")
    if not data.get("fairLockAcquired") or data.get("closedAt") is not None:
        raise GuardError("Lifecycle is not an active acquired phase")
    for role in ("runner", "child"):
        if data.get(role) != expected[role]:
            raise GuardError(f"Lifecycle binding mismatch: {role}")
    if (data["runner"]["parentPid"] != data["ownerPid"]
            or data["child"]["parentPid"] != data["runner"]["pid"]
            or any(data[role]["cwd"] != data["cwd"] for role in ("runner", "child"))):
        raise GuardError("Lifecycle process hierarchy/cwd mismatch")
    return data


def verify_pair(system, binding):
    for role in ("runner", "child"):
        if not matches(system.snapshot(binding[role]["pid"]), binding[role]):
            raise GuardError(f"{role} PID/start/parent/cwd/executable mismatch or gone")


def stop_owned_guard(system, process, identity):
    # A live Popen handle plus its exact recorded identity is required. No
    # audit child/runner PID is ever signalled by this module.
    if process.poll() is not None:
        return "already exited"
    if identity is None or not matches(system.snapshot(process.pid), identity):
        return "identity unavailable or changed; no signal sent"
    process.terminate()
    process.wait(timeout=10)
    return "terminated only verified owned caffeinate"


def start_guard(system, lifecycle_path, expected, receipt_path):
    binding = load_binding(lifecycle_path, expected)
    wanted_receipt = Path(lifecycle_path).parent / (
        f'{binding["model"]}-g{binding["group"]}-attempt-{binding["attempt"]}-keep-awake-v2.json')
    if Path(receipt_path) != wanted_receipt:
        raise GuardError("Wrong attempt-specific guard receipt path")
    receipt = {"version": 2, "phaseId": binding["phaseId"],
               "model": binding["model"], "group": binding["group"],
               "attempt": binding["attempt"], "sourceCommit": binding["sourceCommit"],
               "lifecycle": str(lifecycle_path), "requestedAt": now(),
               "deadlineMsUnchanged": binding["deadlineMs"],
               "globalPowerSettingsChanged": False, "activeInferenceTimeClaim": False,
               "runner": binding["runner"], "child": binding["child"],
               "guard": None, "status": "reserved"}
    exclusive_json(receipt_path, receipt)
    process, guard_identity = None, None
    try:
        verify_pair(system, binding)
        receipt["verifiedImmediatelyBeforeSpawnAt"] = now()
        command = ["/usr/bin/caffeinate", "-i", "-s", "-w", str(binding["child"]["pid"])]
        process = system.spawn_guard(command)
        snapshot = system.snapshot(process.pid)
        if snapshot is None:
            raise GuardError("Owned caffeinate disappeared before identity observation")
        guard_identity = {"pid": process.pid, "parentPid": binding["ownerPid"],
                          "startIdentity": snapshot["startIdentity"], "cwd": binding["cwd"],
                          "executable": "/usr/bin/caffeinate"}
        if not matches(snapshot, guard_identity):
            guard_identity = None
            raise GuardError("Caffeinate identity did not match its own observer")
        receipt.update(command=command, guard=guard_identity, guardSpawnObservedAt=now())
        # Re-read the exact attempt binding as well as both live identities.
        load_binding(lifecycle_path, expected)
        verify_pair(system, binding)
        receipt.update(verifiedImmediatelyAfterSpawnAt=now(), status="running")
        update_owned_json(receipt_path, receipt)
        return process, receipt
    except Exception as error:
        receipt.update(status="withheld-or-stopped", error=str(error))
        if process is not None:
            receipt["guardCleanup"] = stop_owned_guard(system, process, guard_identity)
            receipt["guardExitCode"] = process.poll()
            after = system.snapshot(process.pid)
            receipt["guardIdentityAfter"] = after
            receipt["exactOwnedGuardGone"] = (
                after is None or after["startIdentity"] != guard_identity["startIdentity"]
            ) if guard_identity is not None else None
            receipt["guardIdentityLimitation"] = (
                None if guard_identity is not None else "Exact guard identity was not established; no disappearance inference")
        receipt["childIdentityAfter"] = system.snapshot(binding["child"]["pid"])
        update_owned_json(receipt_path, receipt)
        raise


def finish_guard(system, process, receipt, receipt_path):
    child_after = system.snapshot(receipt["child"]["pid"])
    child_gone = child_after is None or (
        child_after["startIdentity"] != receipt["child"]["startIdentity"])
    if not child_gone:
        receipt["guardCleanup"] = stop_owned_guard(system, process, receipt["guard"])
        receipt["unresolved"] = "Runner ended but exact audit child still exists; no child signalled"
    try:
        receipt["guardExitCode"] = process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        receipt["guardCleanup"] = stop_owned_guard(system, process, receipt["guard"])
        receipt["unresolved"] = "Guard did not exit normally after runner completion"
    guard_after = system.snapshot(process.pid)
    receipt.update(closedAt=now(), childIdentityAfter=child_after,
                   guardIdentityAfter=guard_after, exactOwnedChildGone=child_gone,
                   exactOwnedGuardGone=guard_after is None or (
                       guard_after["startIdentity"] != receipt["guard"]["startIdentity"]),
                   status="closed")
    update_owned_json(receipt_path, receipt)
    return child_gone and receipt["exactOwnedGuardGone"] and not receipt.get("unresolved")
