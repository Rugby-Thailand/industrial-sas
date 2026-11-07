"""One queued phase, one fair wrapper. Never starts a guard while queued."""
from pathlib import Path
import json
import subprocess
import sys
import uuid
from audit_guard_v2 import exclusive_json, now, update_owned_json

out = Path(__file__).resolve().parent
model, group, attempt = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
if model not in ("sol", "kiro") or not 1 <= group <= 6:
    raise SystemExit("Unknown planned group")
if attempt != 1 and (model, group, attempt) != ("sol", 1, 2):
    raise SystemExit("Additional attempt not authorized")
stem = f"{model}-g{group}-attempt-{attempt}"
path = out / f"{stem}-queue-v2.json"
receipt = {"version": 2, "phaseId": str(uuid.uuid4()), "model": model,
           "group": group, "attempt": attempt, "requestedAt": now(),
           "wrapperPid": None, "queuedObservedAt": None, "acquiredObservedAt": None,
           "closedAt": None, "exitCode": None,
           "timestampMeaning": "Flushed wrapper message observations; not exact fcntl syscall timestamps. No guard before acquired observer verifies actual child."}
exclusive_json(path, receipt)
command = [sys.executable, "/tmp/industrial-ui-heavy.py", sys.executable,
           str(out / "audit_observer_v2.py"), model, str(group), str(attempt)]
with (out / f"{stem}-phase-v2.log").open("x") as log:
    wrapper = subprocess.Popen(command, stdout=subprocess.PIPE,
                               stderr=subprocess.STDOUT, text=True, bufsize=1)
    receipt["wrapperPid"] = wrapper.pid
    update_owned_json(path, receipt)
    for line in wrapper.stdout:
        log.write(line)
        log.flush()
        print(line, end="", flush=True)
        if line.strip() == "Stage 2 queued for one bounded heavy phase":
            receipt["queuedObservedAt"] = now()
        if line.strip() == "Stage 2 acquired heavy slot":
            receipt["acquiredObservedAt"] = now()
        update_owned_json(path, receipt)
    code = wrapper.wait()
receipt.update(closedAt=now(), exitCode=code)
update_owned_json(path, receipt)
raise SystemExit(code)
