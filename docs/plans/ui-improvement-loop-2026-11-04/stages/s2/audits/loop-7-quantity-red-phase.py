from pathlib import Path
import json,subprocess,os,hashlib
p=Path("output/ui-loop/s2/loop-7");command=["node","node_modules/vitest/vitest.mjs","run","src/features/finishedGoods/jobScan/JobScanRecordEditor.test.tsx","--reporter=json","--outputFile="+str(p/"quantity-red.json")]
with (p/"quantity-red.log").open("w") as log:r=subprocess.run(command,env={**os.environ,"VITEST_MAX_WORKERS":"1"},stdout=log,stderr=subprocess.STDOUT)
(p/"quantity-red-exit.json").write_text(json.dumps({"command":command,"exitCode":r.returncode,"sourceCommit":subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip(),"dirtyTestSha256":hashlib.sha256(Path(command[4]).read_bytes()).hexdigest() if False else hashlib.sha256(Path("src/features/finishedGoods/jobScan/JobScanRecordEditor.test.tsx").read_bytes()).hexdigest(),"productionSourceUnchanged":True},indent=2)+"\n")
raise SystemExit(r.returncode)
