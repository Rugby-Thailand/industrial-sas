from pathlib import Path
import json,hashlib,subprocess,datetime
out=Path("output/ui-loop/s2/loop-7")
provenance=json.loads((out/"provenance.json").read_text())
binding=json.loads((out/"blind-input-binding.json").read_text())
sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
head=subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip()
assert head==provenance["sourceCommit"]==binding["sourceCommit"]
scopes=["src","messages","convex","package.json","pnpm-lock.yaml","next.config.ts"]
files=subprocess.check_output(["git","ls-files",*scopes],text=True).strip().splitlines()
source=hashlib.sha256()
for f in files:source.update((f+"\0"+sha(f)+"\n").encode())
assert source.hexdigest()==provenance["productionSourceSha256"]
assert not subprocess.check_output(["git","diff","--name-only","HEAD","--",*scopes],text=True).strip()
checks={}
for name,items,base in [("artifacts",provenance["artifacts"],out),("harness",provenance["harnessSha256"],Path(".")),("runnerHashes",binding["runnerHashes"],Path(".")),("frozenInputs",binding["frozenInputs"],out),("promptsAndManifests",binding["promptsAndManifests"],out)]:
 mismatches=[f for f,h in items.items() if sha(base/f)!=h]
 assert not mismatches,(name,mismatches)
 checks[name]={"checked":len(items),"changed":[]}
receipt={"verifiedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),"sourceCommit":head,"sourceSha256":source.hexdigest(),"sourceFiles":len(files),"checks":checks,"claim":"Frozen bytes/source unchanged; not a score or protocol gate pass."}
path=out/"final-freeze-verification.json";assert not path.exists();path.write_text(json.dumps(receipt,indent=2)+"\n");print(json.dumps(receipt,indent=2))
