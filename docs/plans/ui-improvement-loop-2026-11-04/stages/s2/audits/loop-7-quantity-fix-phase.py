from pathlib import Path
import subprocess,json,os,time,hashlib
out=Path('output/ui-loop/s2/loop-7');commands=[('quantity-caller',['node','node_modules/vitest/vitest.mjs','run','src/features/finishedGoods/jobScan/JobScanRecordEditor.test.tsx','src/features/finishedGoods/jobScan/ticketDraft.test.ts','src/features/finishedGoods/jobScan/JobScanRecords.test.tsx','--reporter=json','--outputFile=output/ui-loop/s2/loop-7/focused-attempt-5.json']),('navigation',['pnpm','check:navigation']),('lint',['pnpm','lint']),('typegen',['node','node_modules/next/dist/bin/next','typegen']),('typecheck',[str(Path.cwd()/'.cache/bun-checker/bun-v1.4.3-bun-darwin-aarch64/bun'),'--check','--no-pretty']),('a11y',['node','node_modules/vitest/vitest.mjs','run','--project','a11y'])];results=[]
for label,command in commands:
 start=time.monotonic()
 with (out/f'quantity-fix-{label}.log').open('w') as log: code=subprocess.run(command,env={**os.environ,'VITEST_MAX_WORKERS':'1'},stdout=log,stderr=subprocess.STDOUT).returncode
 results.append({'check':label,'command':command,'exitCode':code,'durationSeconds':round(time.monotonic()-start,2)})
 (out/'quantity-fix-checks.json').write_text(json.dumps({'head':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),'results':results},indent=2)+'\n'); print(label,code,flush=True)
 if code: raise SystemExit(code)
