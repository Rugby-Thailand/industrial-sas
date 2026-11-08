from pathlib import Path
import subprocess,json,os,hashlib,datetime
p=Path("output/ui-loop/s2/loop-13");command=["python3","-m","unittest","discover","-s",str(p),"-p","test_audit_*.py","-v"]
with (p/"observer-v5-tests-attempt-1.log").open("x") as log:r=subprocess.run(command,env={**os.environ,"VITEST_MAX_WORKERS":"1","PYTHONDONTWRITEBYTECODE":"1"},stdout=log,stderr=subprocess.STDOUT)
files=["audit_guard_v2.py","audit_observer_v5.py","audit_queue_v5.py","test_audit_guard_v5.py","audit_frozen_v2.py","test_audit_frozen_v2.py","test_audit_admission_v5.py"]
receipt={"command":command,"exitCode":r.returncode,"finishedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),"hashes":{f:hashlib.sha256((p/f).read_bytes()).hexdigest() for f in files},"authCalls":0,"backendCalls":0,"realAuditChildren":0,"realCaffeinateProcesses":0,"globalPowerChanges":False,"method":"Python unittest with fake process/system snapshots; only temporary test receipts written."}
with (p/"observer-v5-tests-attempt-1.json").open("x") as out:json.dump(receipt,out,indent=2);out.write("\n")
raise SystemExit(r.returncode)
