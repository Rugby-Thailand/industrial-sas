from pathlib import Path
import json,subprocess,os,time
r=Path('output/ui-loop/s2/loop-7');results=[]
commands=[('caller',['node','node_modules/vitest/vitest.mjs','run','src/features/finishedGoods/jobScan/JobScanScreen.retention.test.tsx','src/features/finishedGoods/jobScan/JobScanScreen.test.tsx','src/features/finishedGoods/jobScan/JobScanScreen.capacity.test.tsx','--reporter=json','--outputFile='+str(r/'focused-attempt-4.json')]),('navigation',['pnpm','check:navigation']),('lint',['pnpm','lint'])]
for name,cmd in commands:
 start=time.monotonic()
 with (r/f'visual-fix-{name}.log').open('w') as log:code=subprocess.run(cmd,env={**os.environ,'VITEST_MAX_WORKERS':'1'},stdout=log,stderr=subprocess.STDOUT).returncode
 results.append({'check':name,'command':cmd,'exitCode':code,'seconds':time.monotonic()-start});(r/'visual-fix-checks.json').write_text(json.dumps(results,indent=2)+'\n');print(name,code,flush=True)
 if code:raise SystemExit(code)
