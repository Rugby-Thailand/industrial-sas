# External lifecycle observer. Invoke inside the existing fair heavy wrapper.
# The frozen Codex runner, CLI arguments, prompts and 30minute timer are unchanged.
from pathlib import Path
import subprocess,datetime,json,os,time,shutil,hashlib,sys
out=Path("output/ui-loop/s2/loop-7")
group=int(sys.argv[1]);assert 1<=group<=6
lifePath=out/f"sol-lifecycle-g{group}.json";assert not lifePath.exists()
assert str(Path.cwd()) in Path("/tmp/industrial-sas-ui-heavy.owner").read_text(),"Normal heavy slot not owned"
source=subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip();assert source==json.loads((out/"source-ready.json").read_text())["sourceCommit"]
runnerFile=Path("scripts/ui-loop/stage2/audit-sol.mjs");binding=json.loads((out/"blind-input-binding.json").read_text());assert hashlib.sha256(runnerFile.read_bytes()).hexdigest()==binding["runnerHashes"][str(runnerFile)]
now=lambda:datetime.datetime.now(datetime.timezone.utc).isoformat()
def identity(pid):
 r=subprocess.run(["ps","-p",str(pid),"-o","lstart=,comm="],capture_output=True,text=True)
 return r.stdout.strip() if r.returncode==0 else None
life={"group":group,"sourceCommit":source,"runnerEnteredAfterLockAt":now(),"deadlineMs":1800000,"runnerPid":None,"childPid":None,"childStartIdentity":None,"childObservedAt":None,"closedAt":None,"exitCode":None,"observerLimit":"Child discovery time is observed, not an invented spawn timestamp. Existing frozen runner owns its unchanged30minute deadline. No process signals sent by observer."}
def save():
 tmp=lifePath.with_suffix(f".{os.getpid()}.tmp");tmp.write_text(json.dumps(life,indent=2)+"\n");tmp.replace(lifePath)
runner=subprocess.Popen(["node",str(runnerFile),"7",str(group)])
life["runnerPid"]=runner.pid;save();expected=Path(shutil.which("codex")).resolve()
for _ in range(60):
 if runner.poll() is not None:break
 children=subprocess.run(["pgrep","-P",str(runner.pid)],capture_output=True,text=True).stdout.split()
 for value in children:
  child=int(value);comm=subprocess.run(["ps","-p",value,"-o","comm="],capture_output=True,text=True).stdout.strip()
  if not comm:continue
  mapped=subprocess.run(["lsof","-a","-p",value,"-d","txt","-Fn"],capture_output=True,text=True).stdout.splitlines()
  if "n"+str(expected) not in mapped:continue
  parent=subprocess.run(["ps","-p",value,"-o","ppid="],capture_output=True,text=True).stdout.strip()
  cwd=subprocess.run(["lsof","-a","-p",value,"-d","cwd","-Fn"],capture_output=True,text=True).stdout
  if parent!=str(runner.pid) or "n"+str(Path.cwd()) not in cwd:continue
  start=identity(child)
  if not start:continue
  life.update(childPid=child,childStartIdentity=start,childObservedAt=now(),childCwd=str(Path.cwd()),resolvedExecutable=str(expected));save();print(f"Solgroup{group} realchild verified; lifecycle receipt ready",flush=True);break
 if life["childPid"]:break
 time.sleep(1)
if not life["childPid"]:life["ownershipLimitation"]="No verified real child observed; no keep-awake guard may be started";save()
code=runner.wait();life.update(runnerExitCode=code,closedAt=now(),childIdentityAfter=identity(life["childPid"]) if life["childPid"] else None)
result=out/f"sol-run-results-g{group}.json"
if result.exists():
 run=json.loads(result.read_text());life.update(exitCode=run["exitCode"],runnerRecordedStartedAt=run["startedAt"],runnerRecordedFinishedAt=run["finishedAt"])
save();raise SystemExit(code)
