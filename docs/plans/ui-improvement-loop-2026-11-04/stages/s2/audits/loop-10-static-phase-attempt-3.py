from pathlib import Path
import subprocess,json,os,time,hashlib
out=Path('output/ui-loop/s2/loop-10')
files=['src/features/finishedGoods/jobScan/JobScanRecordEditor.test.tsx','src/features/finishedGoods/jobScan/JobScanRecords.test.tsx']
commands=[('format',['node','node_modules/prettier/bin/prettier.cjs','--write',*files]),('focused',['node','node_modules/vitest/vitest.mjs','run',*files,'--reporter=json','--outputFile='+str(out/'focused-attempt-2.json')]),('lint',['pnpm','lint']),('typecheck',[str(Path.cwd()/'.cache/bun-checker/bun-v1.4.3-bun-darwin-aarch64/bun'),'--check','--no-pretty']),('a11y',['node','node_modules/vitest/vitest.mjs','run','--project','a11y'])]
results=[]
for label,command in commands:
 if label=='focused':
  paths=subprocess.check_output(['git','ls-files','src','messages','convex','package.json','pnpm-lock.yaml','next.config.ts'],text=True).strip().splitlines()
  hashes={p:hashlib.sha256(Path(p).read_bytes()).hexdigest() for p in paths}
  with (out/'focused-attempt-2-source.json').open('x') as f:json.dump({'bindingTiming':'Before execution after formatting','files':hashes},f,indent=2);f.write('\n')
 start=time.monotonic()
 with (out/f'static-{label}-attempt-3.log').open('x') as log:code=subprocess.run(command,env={**os.environ,'VITEST_MAX_WORKERS':'1'},stdout=log,stderr=subprocess.STDOUT).returncode
 results.append({'check':label,'command':command,'exitCode':code,'durationSeconds':round(time.monotonic()-start,2)})
 (out/'static-attempt-3.json').write_text(json.dumps({'head':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),'results':results},indent=2)+'\n');print(label,code,flush=True)
 if code:raise SystemExit(code)
