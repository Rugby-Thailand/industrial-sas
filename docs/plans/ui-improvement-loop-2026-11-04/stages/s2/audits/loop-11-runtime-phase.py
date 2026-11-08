from pathlib import Path
import json,hashlib,subprocess,datetime,sys
out=Path("output/ui-loop/s2/loop-11")
source=subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip()
assert source==json.loads((out/"source-ready.json").read_text())["sourceCommit"]
assert not subprocess.check_output(["git","diff","--name-only","HEAD","--","src","messages","convex"])
front=json.loads((out/"frontend-receipt.json").read_text());assert front["sourceCommit"]==source
assert Path(".next-build/BUILD_ID").read_text().strip()==front["buildId"]
attempt=int(sys.argv[1]) if len(sys.argv)>1 else 1
only=sys.argv[2] if len(sys.argv)>2 else ""
stem=f"browser-runtime-attempt-{attempt}"
assert not (out/f"{stem}.json").exists(),"Preserve prior attempt"
backend=Path("/tmp/industrial-sas-ui-backend-ready.json")
before=backend.read_bytes();(out/f"{stem}-backend-before.json").write_bytes(before)
command=["node","scripts/ui-loop/stage2/runtime.mjs","11",only,str(attempt)]
receipt={"sourceCommit":source,"buildId":front["buildId"],"runtimeHelperSha256":hashlib.sha256(Path(command[1]).read_bytes()).hexdigest(),"command":command,"startedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),"packageAssignment":"CLOSED; no assignment authorized","backendBeforeSha256":hashlib.sha256(before).hexdigest()}
with (out/f"{stem}.log").open("w") as log:
 result=subprocess.run(command,stdout=log,stderr=subprocess.STDOUT)
after=backend.read_bytes();(out/f"{stem}-backend-after.json").write_bytes(after)
receipt.update(exitCode=result.returncode,finishedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),backendAfterSha256=hashlib.sha256(after).hexdigest())
if (out/f"{stem}.json").exists():
 data=json.loads((out/f"{stem}.json").read_text());receipt.update(checks=len(data["checks"]),passed=sum(c["pass"] for c in data["checks"]))
receipt["authLimitation"]="Shared runner attempts session revocation when session ID established; remote readback not verified. Process exit does not establish revocation."
(out/f"{stem}-exit.json").write_text(json.dumps(receipt,indent=2)+"\n")
print(json.dumps({k:receipt[k] for k in ["exitCode","checks","passed"] if k in receipt}),flush=True)
raise SystemExit(result.returncode)
