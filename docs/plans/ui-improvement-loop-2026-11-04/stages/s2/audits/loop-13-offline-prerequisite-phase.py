from pathlib import Path
import hashlib,json,os,subprocess,sys,time
out=Path("output/ui-loop/s2/loop-13")
command=["python3",str(out/"observer-test-phase.py")]
r=subprocess.run(command,env={**os.environ,"PYTHONDONTWRITEBYTECODE":"1"})
if r.returncode:sys.exit(r.returncode)
command=["python3",str(out/"wiring_proof.py")]
files=[out/name for name in ["audit_guard_v2.py","audit_observer_v5.py","audit_queue_v5.py","audit_frozen_v2.py","wiring_proof.py"]]
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
before={str(p):sha(p) for p in files}
start=time.monotonic()
with (out/"wiring-proof-attempt-1.log").open("x") as log:
 r=subprocess.run(command,env={**os.environ,"PYTHONDONTWRITEBYTECODE":"1","VITEST_MAX_WORKERS":"1"},stdout=log,stderr=subprocess.STDOUT)
after={str(p):sha(p) for p in files}
with (out/"wiring-proof-attempt-1.json").open("x") as receipt:
 json.dump({"command":command,"exitCode":r.returncode,"durationSeconds":time.monotonic()-start,"inputHashes":before,"sourceEqual":before==after,"logSha256":sha(out/"wiring-proof-attempt-1.log"),"scope":"Six fake-process cases against actual observer.run; no native guard/model/auth/backend calls"},receipt,indent=2);receipt.write("\n")
assert before==after
sys.exit(r.returncode)
