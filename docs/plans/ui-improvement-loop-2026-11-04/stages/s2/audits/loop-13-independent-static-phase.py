from pathlib import Path
import subprocess,json,os,time,hashlib
out=Path('output/ui-loop/s2/loop-13')
assert json.loads((out/'focused-attempt-1-command.json').read_text())['exitCode']==1
assert (out/'focused-attempt-1-failure-assessment.json').exists()
# Independent static validation only; does not reconcile or accept failed caller tests.
files=json.loads((out/'source-files.json').read_text())
assert all(hashlib.sha256(Path(f).read_bytes()).hexdigest()==h for f,h in files.items())
commands=[('navigation',['pnpm','check:navigation']),('lint',['pnpm','lint']),('typegen',['node','node_modules/next/dist/bin/next','typegen']),('typecheck',[str(Path.cwd()/'.cache/bun-checker/bun-v1.4.3-bun-darwin-aarch64/bun'),'--check','--no-pretty']),('a11y',['node','node_modules/vitest/vitest.mjs','run','--project','a11y'])];results=[]
for label,command in commands:
 start=time.monotonic()
 with (out/f'static-{label}-attempt-1.log').open('x') as log: code=subprocess.run(command,env={**os.environ,'VITEST_MAX_WORKERS':'1'},stdout=log,stderr=subprocess.STDOUT).returncode
 results.append({'check':label,'command':command,'exitCode':code,'durationSeconds':round(time.monotonic()-start,2)})
 (out/'static-attempt-1.json').write_text(json.dumps({'head':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),'results':results},indent=2)+'\n'); print(label,code,flush=True)
 if code: raise SystemExit(code)

assert all(hashlib.sha256(Path(f).read_bytes()).hexdigest()==h for f,h in files.items())
(out/'static-source-postcheck.json').open('x').write(json.dumps({'sourceCommit':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),'allSourceHashesEqual':True,'sourceFiles':len(files)},indent=2)+'\n')
