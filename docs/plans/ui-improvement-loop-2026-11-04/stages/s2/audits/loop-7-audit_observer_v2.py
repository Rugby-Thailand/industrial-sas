"""One acquired audit phase; automatically guard its verified actual model child."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time

from audit_guard_v2 import (GuardError, System, binding_path, exclusive_json,
                            finish_guard, now, start_guard, update_owned_json)

from audit_frozen_v2 import verify_frozen

OUT = Path(__file__).resolve().parent


def verify_lock(system, owner_text, cwd, observer_pid):
    owner, owner_cwd = owner_text.strip().split(maxsplit=1)
    owner = int(owner)
    if owner_cwd != cwd:
        raise GuardError("Heavy lock belongs to another worktree")
    current, seen = observer_pid, set()
    while current and current not in seen:
        seen.add(current)
        snapshot = system.snapshot(current)
        if snapshot is None:
            raise GuardError("Cannot verify heavy-owner ancestry")
        if current == owner:
            if snapshot["cwd"] != cwd:
                raise GuardError("Heavy owner cwd differs")
            return owner
        current = snapshot["parentPid"]
    raise GuardError("Normal heavy owner is not an ancestor")


def expected_identity(snapshot, executable, parent, cwd):
    if snapshot is None or snapshot["parentPid"] != parent or snapshot["cwd"] != cwd:
        raise GuardError("Process disappeared or has wrong parent/cwd")
    if executable not in snapshot["executables"]:
        raise GuardError("Resolved process executable differs")
    return {key: snapshot[key] for key in ("pid", "parentPid", "startIdentity", "cwd")} | {
        "executable": executable}


def preserve_sol_first_attempt():
    kiro_phase = json.loads((OUT / "kiro-g1-attempt-1-observer-v2.json").read_text())
    if not kiro_phase.get("closedAt") or not kiro_phase.get("guardCleanupPassed"):
        raise GuardError("Ordinary Kiro g1 has not finished with verified guard cleanup")
    archive = OUT / "sol-g1-failed-attempt-1"
    archive.mkdir(exist_ok=False)  # Also prevents a third launch through this path.
    names = ["codex-sol-g1.log", "sol-run-results-g1.json", "sol-lifecycle-g1.json",
             "audit-sol-g1-phase.log", "sol-g1-attempt-1-failure.json",
             "sol-g1-attempt-1-sleep-events.log", "sol-g1-attempt-1-sleep-events-summary.log"]
    files = {}
    for name in names:
        data = (OUT / name).read_bytes()
        target = archive / name
        with target.open("xb") as stream:
            stream.write(data)
        assert target.read_bytes() == data
        files[name] = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
    exclusive_json(archive / "preservation.json", {
        "files": files, "noRawAuditProduced": not (OUT / "raw-sol-g1.json").exists(),
        "note": "Failed first attempt remains failed; exact exit signal and active inference duration unknown."})


def run(model, group, attempt):
    if model not in ("sol", "kiro") or not 1 <= group <= 6:
        raise GuardError("Unknown planned group")
    if attempt != 1 and (model, group, attempt) != ("sol", 1, 2):
        raise GuardError("No authorization for this additional attempt")
    if (model, group, attempt) == ("sol", 1, 1):
        raise GuardError("Original Sol g1 attempt already failed; do not duplicate it")
    system, cwd = System(), str(Path.cwd())
    owner = verify_lock(system, Path("/tmp/industrial-sas-ui-heavy.owner").read_text(), cwd, os.getpid())
    stem = f"{model}-g{group}-attempt-{attempt}"
    queue = json.loads((OUT / f"{stem}-queue-v2.json").read_text())
    for key, value in (("model", model), ("group", group), ("attempt", attempt)):
        if queue[key] != value:
            raise GuardError("Queue attempt binding mismatch")
    source = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    if source != json.loads((OUT / "source-ready.json").read_text())["sourceCommit"]:
        raise GuardError("Frozen source changed")
    frozen_equality = verify_frozen(Path(cwd), OUT)
    lifecycle = binding_path(OUT, model, group, attempt)
    receipt_path = OUT / f"{stem}-keep-awake-v2.json"
    observer_path = OUT / f"{stem}-observer-v2.json"
    if any(path.exists() for path in (lifecycle, receipt_path, observer_path)):
        raise GuardError("Attempt/guard already exists")
    label = "sol" if model == "sol" else "opus"
    if (OUT / f"raw-{label}-g{group}.json").exists():
        raise GuardError("Raw result already exists")
    if (model, group, attempt) == ("sol", 1, 2):
        preserve_sol_first_attempt()
    elif any((OUT / name).exists() for name in (
            f"{model}-run-results-g{group}.json",
            f"{model}-lifecycle-g{group}.json",
            f"codex-sol-g{group}.log" if model == "sol" else f"kiro-opus-g{group}.log")):
        raise GuardError("Earlier canonical output exists; preserve and diagnose first")
    runner_file = Path(f"scripts/ui-loop/stage2/audit-{model}.mjs")
    binding = json.loads((OUT / "blind-input-binding.json").read_text())
    if hashlib.sha256(runner_file.read_bytes()).hexdigest() != binding["runnerHashes"][str(runner_file)]:
        raise GuardError("Frozen CLI runner differs")
    node = str(Path(shutil.which("node")).resolve())
    executable = str(Path(shutil.which("codex") if model == "sol"
                          else "/Users/macbook/.local/bin/kiro-cli").resolve())
    phase = {"version": 2, "phaseId": queue["phaseId"], "model": model, "group": group,
             "attempt": attempt, "sourceCommit": source, "fairLockAcquired": True,
             "heavyOwnerPid": owner, "enteredAfterLockAt": now(), "closedAt": None,
             "deadlineMs": 1800000 if model == "sol" else 1200000,
             "ownerPid": os.getpid(), "cwd": cwd, "runner": None, "child": None,
             "guardCleanupPassed": False, "frozenEquality": frozen_equality,
             "actualQueueReceipt": f"{stem}-queue-v2.json",
             "limits": "Observer timestamps are observations, not invented child spawn times. Frozen CLI runner owns the unchanged deadline; observer never signals audit processes."}
    exclusive_json(observer_path, phase)
    runner = subprocess.Popen([node, str(runner_file), "7", str(group)], cwd=cwd)
    guard = guard_receipt = None
    try:
        phase["runner"] = expected_identity(system.snapshot(runner.pid), node, os.getpid(), cwd)
        update_owned_json(observer_path, phase)
        # Observe immediately inside the acquired phase, never wait for another
        # assistant turn. The unchanged CLI runner has already set its deadline.
        discover_until = time.monotonic() + 30
        while runner.poll() is None and time.monotonic() < discover_until:
            children = subprocess.run(["pgrep", "-P", str(runner.pid)],
                                      capture_output=True, text=True).stdout.split()
            for value in children:
                snap = system.snapshot(int(value))
                if snap is not None and executable in snap["executables"]:
                    phase["child"] = expected_identity(snap, executable, runner.pid, cwd)
                    break
            if phase["child"]:
                break
            time.sleep(0.1)
        if not phase["child"]:
            raise GuardError("No verified actual model child observed; no guard started")
        phase["childBoundAt"] = now()
        exclusive_json(lifecycle, phase)
        update_owned_json(observer_path, phase)
        guard, guard_receipt = start_guard(system, lifecycle, phase, receipt_path)
        print(f"{stem}: verified actual child and immediate owned guard started", flush=True)
    except Exception as error:
        phase["validationFailure"] = str(error)
        update_owned_json(observer_path, phase)
        print(f"{stem}: VALIDATION FAILURE; no further group; {error}", flush=True)
        # Do not signal the audit child/runner. Its original deadline remains.
    code = runner.wait()
    phase.update(runnerExitCode=code, closedAt=now(),
                 runnerIdentityAfter=system.snapshot(runner.pid),
                 childIdentityAfter=system.snapshot(phase["child"]["pid"]) if phase["child"] else None)
    if guard is not None:
        phase["guardCleanupPassed"] = finish_guard(system, guard, guard_receipt, receipt_path)
    if model == "kiro" and (OUT / f"kiro-lifecycle-g{group}.json").exists():
        raw = (OUT / f"kiro-lifecycle-g{group}.json").read_bytes()
        phase["frozenRunnerLifecycle"] = {"path": f"kiro-lifecycle-g{group}.json",
                                           "sha256": hashlib.sha256(raw).hexdigest(),
                                           "data": json.loads(raw)}
    elif model == "sol":
        phase["signalLimit"] = "Frozen Sol runner does not record exit signal or timer-fired timestamp; do not infer them."
    update_owned_json(observer_path, phase)
    if lifecycle.exists():
        update_owned_json(lifecycle, phase)
    return code if code else (0 if phase["guardCleanupPassed"] and not phase.get("validationFailure") else 70)


if __name__ == "__main__":
    raise SystemExit(run(sys.argv[1], int(sys.argv[2]), int(sys.argv[3])))
