from pathlib import Path
import json,subprocess,datetime,hashlib
out=Path("output/ui-loop/s2/loop-6")
receipt=out/"kiro-g1-attempt-2-keep-awake.json"
assert not receipt.exists(),"Preserve prior keep-awake receipt"
life=json.loads((out/"kiro-lifecycle-g1.json").read_text())
assert life["group"]==1 and life["closedAt"] is None and life["childPid"]
child=life["childPid"];runner=life["runnerPid"]
def identity(pid):
 r=subprocess.run(["ps","-p",str(pid),"-o","lstart=,comm="],capture_output=True,text=True)
 return r.stdout.strip() if r.returncode==0 else None
assert identity(child)==life["childStartIdentity"],"Child start identity changed"
assert int(subprocess.check_output(["ps","-p",str(child),"-o","ppid="],text=True).strip())==runner
cwd=subprocess.check_output(["lsof","-a","-p",str(child),"-d","cwd","-Fn"],text=True)
assert "n"+str(Path.cwd()) in cwd,"Foreign child cwd"
command=["/usr/bin/caffeinate","-i","-s","-w",str(child)]
now=lambda:datetime.datetime.now(datetime.timezone.utc).isoformat()
r={"authorization":"Coordinator scoped approval for ONE identical Loop6 Kirog1retry only","childPid":child,"childStartIdentity":life["childStartIdentity"],"runnerPid":runner,"childCwd":str(Path.cwd()),"command":command,"startedAt":now(),"globalPowerSettingsChanged":False,"auditDeadlineMsUnchanged":1200000,"activeModelTimeClaim":False}
with (out/"kiro-g1-attempt-2-keep-awake.log").open("w") as log:
 guard=subprocess.Popen(command,stdout=log,stderr=subprocess.STDOUT)
 r.update(caffeinatePid=guard.pid,caffeinateStartIdentity=identity(guard.pid))
 receipt.write_text(json.dumps(r,indent=2)+"\n")
 if identity(child)!=life["childStartIdentity"]:
  guard.terminate();r["ownedGuardStoppedReason"]="Child ownership changed before second verification; no child signalled"
 r["caffeinateExitCode"]=guard.wait()
 r.update(closedAt=now(),childIdentityAfter=identity(child),caffeinateIdentityAfter=identity(guard.pid))
 r["ownedChildGone"]=r["childIdentityAfter"]!=life["childStartIdentity"]
 r["ownedCaffeinateGone"]=r["caffeinateIdentityAfter"]!=r["caffeinateStartIdentity"]
 receipt.write_text(json.dumps(r,indent=2)+"\n")
print(json.dumps({k:r[k] for k in ["caffeinateExitCode","ownedChildGone","ownedCaffeinateGone"]}),flush=True)
