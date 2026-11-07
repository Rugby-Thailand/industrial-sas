from pathlib import Path
import subprocess,json,os,time,hashlib
out=Path('output/ui-loop/s2/loop-8')
commands=[('caller',['node','node_modules/vitest/vitest.mjs','run','src/features/finishedGoods/jobScan/PhotoCapture.test.tsx','--reporter=json','--outputFile='+str(out/'focused-attempt-2.json')]),('navigation',['pnpm','check:navigation']),('lint',['pnpm','lint']),('typegen',['node','node_modules/next/dist/bin/next','typegen']),('typecheck',[str(Path.cwd()/'.cache/bun-checker/bun-v1.4.3-bun-darwin-aarch64/bun'),'--check','--no-pretty'])]
results=[]
for label,command in commands:
 start=time.monotonic()
 with (out/f'preview-target-{label}.log').open('x') as log:code=subprocess.run(command,env={**os.environ,'VITEST_MAX_WORKERS':'1'},stdout=log,stderr=subprocess.STDOUT).returncode
 results.append({'check':label,'command':command,'exitCode':code,'seconds':round(time.monotonic()-start,2)})
 (out/'preview-target-checks.json').write_text(json.dumps({'head':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),'photoSourceSha256':hashlib.sha256(Path('src/features/finishedGoods/jobScan/PhotoCapture.tsx').read_bytes()).hexdigest(),'results':results},indent=2)+'\n');print(label,code,flush=True)
 if code:raise SystemExit(code)
