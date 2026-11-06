"""One fair Kiro group; observer timestamps exclude queue wait from child runtime."""
import datetime
import json
import os
from pathlib import Path
import subprocess
import sys

loop, group = sys.argv[1:]
if not loop.isdigit() or not group.isdigit() or int(group) < 1:
    raise SystemExit("Provide loop and one group number")
out = Path(f"output/ui-loop/s2/loop-{loop}")
receipt_path = out / f"kiro-phase-g{group}.json"
if receipt_path.exists():
    raise SystemExit("Preserve prior lifecycle receipt before another attempt")

def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()

receipt = {
    "loop": int(loop), "group": int(group), "requestedAt": now(),
    "wrapperPid": None, "queuedObservedAt": None, "acquiredObservedAt": None,
    "wrapperClosedAt": None, "wrapperExitCode": None,
    "childLifecycle": f"kiro-lifecycle-g{group}.json",
    "timestampMeaning": "Queue/acquired timestamps observe the shared wrapper's flushed messages, not the exact fcntl syscall. Child spawn/close and deadline signals are recorded separately by the owned runner. No full arguments or secrets are recorded here.",
}

def record():
    temporary = receipt_path.with_suffix(f".{os.getpid()}.tmp")
    temporary.write_text(json.dumps(receipt, indent=2) + "\n")
    temporary.replace(receipt_path)

record()
command = ["python3", "/tmp/industrial-ui-heavy.py", "node",
           "scripts/ui-loop/stage2/audit-kiro.mjs", loop, group]
with (out / f"audit-opus-g{group}-phase.log").open("w") as log:
    child = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                             text=True, bufsize=1)
    receipt["wrapperPid"] = child.pid
    record()
    for line in child.stdout:
        log.write(line)
        log.flush()
        print(line, end="", flush=True)
        if line.strip() == "Stage 2 queued for one bounded heavy phase":
            receipt["queuedObservedAt"] = now()
            record()
        if line.strip() == "Stage 2 acquired heavy slot":
            receipt["acquiredObservedAt"] = now()
            record()
    code = child.wait()
receipt["wrapperClosedAt"] = now()
receipt["wrapperExitCode"] = code
record()
raise SystemExit(code)
