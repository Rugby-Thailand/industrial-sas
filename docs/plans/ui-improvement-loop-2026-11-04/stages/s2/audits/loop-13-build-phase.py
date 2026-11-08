from pathlib import Path
import subprocess,json,os,time,hashlib
out=Path('output/ui-loop/s2/loop-13');source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
assert source==json.loads((out/'source-ready.json').read_text())['sourceCommit']
assert all(r['exitCode']==0 for r in json.loads((out/'static-attempt-1.json').read_text())['results'])
assert json.loads((out/'static-source-postcheck.json').read_text())['allSourceHashesEqual']
assert not subprocess.check_output(['git','diff','--name-only','HEAD','--','src','messages','convex','package.json','pnpm-lock.yaml','next.config.ts'])
subprocess.run(['node','--input-type=module','-e','process.loadEnvFile(".env.local"); if (!/^http:\\/\\/(127\\.0\\.0\\.1|localhost):\\d+$/.test(process.env.NEXT_PUBLIC_CONVEX_URL ?? "") || !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") || process.env.ALLOW_LOCAL_TEST_SEED !== "true") throw Error("Local TEST verification failed");'],check=True)
# Stop only the exact original owned frontend after fresh identity checks.
import signal
old=Path('output/ui-loop/s2/loop-12');front=json.loads((old/'frontend-receipt.json').read_text());pid=front['pid']
checks=[]
def observed(command):
 r=subprocess.run(command,capture_output=True,text=True);checks.append({'command':command,'exitCode':r.returncode,'stdout':r.stdout,'stderr':r.stderr});return r
identity=observed(['ps','-p',str(pid),'-o','pid=,ppid=,lstart=,command='])
cwd=observed(['lsof','-a','-p',str(pid),'-d','cwd','-Fn'])
exe=observed(['lsof','-a','-p',str(pid),'-d','txt','-Fn'])
listener=observed(['lsof','-nP','-iTCP:3172','-sTCP:LISTEN','-Fp'])
children=observed(['pgrep','-P',str(pid)])
with (out/'frontend-stop-precheck.json').open('x') as f:json.dump({'oldReceiptSha256':hashlib.sha256((old/'frontend-receipt.json').read_bytes()).hexdigest(),'checks':checks},f,indent=2);f.write('\n')
assert identity.returncode==0 and ' '.join(identity.stdout.split())==' '.join(front['identity'].split())
assert cwd.returncode==0 and f'n{Path.cwd()}\n' in cwd.stdout
assert exe.returncode==0 and 'n/opt/homebrew/Cellar/node@24/24.19.0/bin/node\n' in exe.stdout
assert listener.returncode==0 and listener.stdout==f'p{pid}\nf12\n'
assert children.returncode==1 and not children.stdout
assert Path('.next-build/BUILD_ID').read_text().strip()==front['buildId']
assert not Path('output/ui-loop/s2/loop-12/production-build-preserved').exists()
# Recheck immediately before the sole signal, never signal a replacement PID.
assert ' '.join(subprocess.check_output(['ps','-p',str(pid),'-o','pid=,ppid=,lstart=,command='],text=True).split())==' '.join(front['identity'].split())
os.kill(pid,signal.SIGTERM)
for _ in range(100):
 r=subprocess.run(['ps','-p',str(pid),'-o','pid='],capture_output=True,text=True)
 if r.returncode==1 and not r.stdout:break
 time.sleep(.1)
else:raise RuntimeError('Owned frontend did not close; no second signal')
listeners=subprocess.run(['lsof','-nP','-iTCP:3172','-sTCP:LISTEN','-Fp'],capture_output=True,text=True)
assert listeners.returncode==1 and not listeners.stdout
with (out/'frontend-stopped.json').open('x') as f:json.dump({'pid':pid,'signal':'SIGTERM','identityGone':True,'portFree':True,'otherProcessesSignalled':False},f,indent=2);f.write('\n')
def filemap(base):
 return {str(p.relative_to(base)):hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(base.rglob('*')) if p.is_file()}
originalBuild=filemap(Path('.next-build'))
Path('.next-build').rename('output/ui-loop/s2/loop-12/production-build-preserved')
assert filemap(Path('output/ui-loop/s2/loop-12/production-build-preserved'))==originalBuild
with (out/'prior-build-preservation.json').open('x') as f:json.dump({'priorBuildId':front['buildId'],'preservedDirectory':'output/ui-loop/s2/loop-12/production-build-preserved','allBytesEqualAfterRename':True,'files':originalBuild},f,indent=2);f.write('\n')
ts=Path('tsconfig.json');original=ts.read_bytes();command=['node','node_modules/next/dist/bin/next','build','--webpack'];start=time.monotonic();code=None
try:
 with (out/'build-attempt-1.log').open('x') as log:code=subprocess.run(command,env={**os.environ,'NEXT_DIST_DIR':'.next-build'},stdout=log,stderr=subprocess.STDOUT).returncode
finally:
 ts.write_bytes(original)
 receipt={'sourceCommit':source,'command':command,'exitCode':code,'durationSeconds':time.monotonic()-start,'tsconfigBeforeSha256':hashlib.sha256(original).hexdigest(),'tsconfigAfterSha256':hashlib.sha256(ts.read_bytes()).hexdigest(),'stoppedFrontendPids':[pid],'backendLifecycleTouched':False}
 with (out/'build-attempt-1-provenance.json').open('x') as f:json.dump(receipt,f,indent=2);f.write('\n')
if code:raise SystemExit(code)
with (out/'package-feedback-assets.log').open('x') as log:subprocess.run(['node','scripts/ui-loop/stage2/package-feedback-assets.mjs'],stdout=log,stderr=subprocess.STDOUT,check=True)
print('Build and local barcode assets complete',flush=True)
