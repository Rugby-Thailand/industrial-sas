"""Submit the nine remaining ordinary groups, one completed fair phase at a time.

No retries, new groups, changed prompts, or model feedback. Each invocation of
the existing queue releases its heavy slot before the next invocation starts.
"""
from pathlib import Path
import hashlib
import json
import subprocess
import sys
import uuid
from audit_frozen_v2 import verify_frozen
from audit_guard_v2 import exclusive_json, now, update_owned_json

OUT = Path(__file__).resolve().parent
ROOT = Path.cwd()
PLAN = [("kiro", 2), ("sol", 3), ("kiro", 3), ("sol", 4),
        ("kiro", 4), ("sol", 5), ("kiro", 5), ("sol", 6), ("kiro", 6)]


def verify_completed(model, group):
    stem = f"{model}-g{group}-attempt-1"
    queue = json.loads((OUT / f"{stem}-queue-v2.json").read_text())
    phase = json.loads((OUT / f"{stem}-observer-v2.json").read_text())
    assert queue["closedAt"] and queue["exitCode"] == 0
    assert phase["closedAt"] and phase["runnerExitCode"] == 0
    assert phase["guardCleanupPassed"] and not phase.get("validationFailure")
    assert phase["runnerIdentityAfter"] is None and phase["childIdentityAfter"] is None
    label = "sol" if model == "sol" else "opus"
    raw = OUT / f"raw-{label}-g{group}.json"
    assert isinstance(json.loads(raw.read_text())["screens"], list)
    equality = verify_frozen(ROOT, OUT)
    for file, expected in json.loads((OUT / "mandatory-current-bytes-preflight.json").read_text())["files"].items():
        assert hashlib.sha256(Path(file).read_bytes()).hexdigest() == expected
    return {"model": model, "group": group, "attempt": 1,
            "rawSha256": hashlib.sha256(raw.read_bytes()).hexdigest(),
            "processAndOwnedCleanupPassed": True, "frozenEquality": equality,
            "protocolEligibility": "Separate manual access assessment required; never inferred from exit."}


if __name__ == "__main__":
    for pair in [("sol", 1), ("kiro", 1), ("sol", 2)]:
        verify_completed(*pair)
    receipt_path = OUT / "ordinary-continuation-v2.json"
    receipt = {"phaseId": str(uuid.uuid4()), "startedAt": now(), "plan": PLAN, "completed": [],
               "onePhaseAtATime": True, "retries": 0, "status": "running"}
    exclusive_json(receipt_path, receipt)
    try:
        for model, group in PLAN:
            receipt["current"] = {"model": model, "group": group, "attempt": 1}
            update_owned_json(receipt_path, receipt)
            subprocess.run([sys.executable, str(OUT / "audit_queue_v4.py"),
                            model, str(group), "1"], cwd=ROOT, check=True)
            receipt["completed"].append(verify_completed(model, group))
            update_owned_json(receipt_path, receipt)
            print(f"Closed and verified {model} group {group}; next slot may now be queued", flush=True)
        receipt.update(status="completed", closedAt=now())
    except BaseException as error:
        receipt.update(status="stopped", closedAt=now(), reason=type(error).__name__)
        raise
    finally:
        update_owned_json(receipt_path, receipt)
