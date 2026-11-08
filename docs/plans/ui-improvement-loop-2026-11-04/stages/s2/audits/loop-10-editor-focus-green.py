from pathlib import Path
import subprocess,os,json,time
p=Path("output/ui-loop/s2/loop-10")
command=['node', 'node_modules/vitest/vitest.mjs', 'run', 'src/features/finishedGoods/jobScan/JobScanRecords.test.tsx', 'src/features/finishedGoods/jobScan/JobScanRecordEditor.test.tsx', 'src/features/finishedGoods/PackageScanScreen.test.tsx', '--reporter=json', '--outputFile=output/ui-loop/s2/loop-10/editor-focus-green.json']
start=time.monotonic()
with (p/"editor-focus-green.log").open("x") as log:r=subprocess.run(command,env={**os.environ,"VITEST_MAX_WORKERS":"1"},stdout=log,stderr=subprocess.STDOUT)
(p/"editor-focus-green-command.json").write_text(json.dumps({"command":command,"exitCode":r.returncode,"seconds":time.monotonic()-start},indent=2)+"\n")
print("focused caller exit",r.returncode)
raise SystemExit(r.returncode)
