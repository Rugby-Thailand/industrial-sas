from pathlib import Path
import json,subprocess,datetime,hashlib,sys
out=Path("output/ui-loop/s2/loop-7")
model,group,attempt=sys.argv[1:]
assert model in ["kiro","sol"] and group in [str(x) for x in range(1,7)] and attempt=="1"
stem=f"{model}-g{group}-attempt-{attempt}"
receipt=out/f"{stem}-keep-awake.json"
assert not receipt.exists(),"Preserve prior keep-awake receipt"
lifePath=out/f"{model}-lifecycle-g{group}.json"
supplement=out/f"sol-verified-child-g{group}.json"
if model=="sol" and supplement.exists():lifePath=supplement
life=json.loads(lifePath.read_text())
assert life["group"]==int(group) and life["closedAt"] is None and life["childPid"]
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
r={"authorization":"Coordinator per-phase approval for remaining already-planned ordinary Stage2 Sol/Kiro auditgroups; no retry/group increase","childPid":child,"childStartIdentity":life["childStartIdentity"],"runnerPid":runner,"childCwd":str(Path.cwd()),"command":command,"startedAt":now(),"globalPowerSettingsChanged":False,"auditDeadlineMsUnchanged":life["deadlineMs"],"activeModelTimeClaim":False}
with (out/f"{stem}-keep-awake.log").open("w") as log:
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
