from pathlib import Path
import subprocess,json,hashlib,os,datetime
out=Path("output/ui-loop/s2/loop-11")
first=subprocess.run(["python3",str(out/"observer-test-phase.py")])
if first.returncode:raise SystemExit(first.returncode)
command=["python3",str(out/"wiring_proof.py")]
with (out/"wiring-proof-attempt-1.log").open("x") as log:result=subprocess.run(command,env={**os.environ,"VITEST_MAX_WORKERS":"1","PYTHONDONTWRITEBYTECODE":"1"},stdout=log,stderr=subprocess.STDOUT)
(out/"wiring-proof-attempt-1.json").open("x").write(json.dumps({"command":command,"exitCode":result.returncode,"finishedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),"sourceSha256":hashlib.sha256((out/"wiring_proof.py").read_bytes()).hexdigest(),"observerSha256":hashlib.sha256((out/"audit_observer_v5.py").read_bytes()).hexdigest(),"actualObserverRun":True,"realModelProcesses":0,"nativeGuardProcesses":0,"authBackendCalls":0,"scope":"Separate six-case fake-process wiring proof; not added to original40 count or live audit evidence."},indent=2)+"\n")
print("Separate wiring proof exit",result.returncode,flush=True)
raise SystemExit(result.returncode)
