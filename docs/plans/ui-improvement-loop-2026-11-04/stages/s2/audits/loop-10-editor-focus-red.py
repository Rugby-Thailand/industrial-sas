from pathlib import Path
import subprocess,os,json,time
p=Path("output/ui-loop/s2/loop-10")
command=['node', 'node_modules/vitest/vitest.mjs', 'run', 'src/features/finishedGoods/jobScan/JobScanRecords.test.tsx', '-t', 'returns the .*opened correction', '--reporter=json', '--outputFile=output/ui-loop/s2/loop-10/editor-focus-red.json']
start=time.monotonic()
with (p/"editor-focus-red.log").open("x") as log:r=subprocess.run(command,env={**os.environ,"VITEST_MAX_WORKERS":"1"},stdout=log,stderr=subprocess.STDOUT)
(p/"editor-focus-red-command.json").write_text(json.dumps({"command":command,"exitCode":r.returncode,"seconds":time.monotonic()-start},indent=2)+"\n")
print("focused red exit",r.returncode)
raise SystemExit(r.returncode)
