from pathlib import Path
import subprocess,json,os,time,hashlib
out=Path('output/ui-loop/s2/loop-11');source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
assert source==json.loads((out/'source-ready.json').read_text())['sourceCommit']
assert not subprocess.check_output(['git','diff','--name-only','HEAD','--','src','messages','convex','package.json','pnpm-lock.yaml','next.config.ts'])
subprocess.run(['node','--input-type=module','-e','process.loadEnvFile(".env.local"); if (!/^http:\\/\\/(127\\.0\\.0\\.1|localhost):\\d+$/.test(process.env.NEXT_PUBLIC_CONVEX_URL ?? "") || !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") || process.env.ALLOW_LOCAL_TEST_SEED !== "true") throw Error("Local TEST verification failed");'],check=True)
listeners=subprocess.run(['lsof','-nP','-iTCP:3172','-sTCP:LISTEN','-Fp'],capture_output=True,text=True)
assert listeners.returncode==1 and not listeners.stdout,'Assigned frontend port must be free; no process signals authorized by this build helper'
ts=Path('tsconfig.json');original=ts.read_bytes();command=['node','node_modules/next/dist/bin/next','build','--webpack'];start=time.monotonic();code=None
try:
 with (out/'build-attempt-1.log').open('x') as log:code=subprocess.run(command,env={**os.environ,'NEXT_DIST_DIR':'.next-build'},stdout=log,stderr=subprocess.STDOUT).returncode
finally:
 ts.write_bytes(original)
 receipt={'sourceCommit':source,'command':command,'exitCode':code,'durationSeconds':time.monotonic()-start,'tsconfigBeforeSha256':hashlib.sha256(original).hexdigest(),'tsconfigAfterSha256':hashlib.sha256(ts.read_bytes()).hexdigest(),'stoppedFrontendPids':[],'backendLifecycleTouched':False}
 with (out/'build-attempt-1-provenance.json').open('x') as f:json.dump(receipt,f,indent=2);f.write('\n')
if code:raise SystemExit(code)
with (out/'package-feedback-assets.log').open('x') as log:subprocess.run(['node','scripts/ui-loop/stage2/package-feedback-assets.mjs'],stdout=log,stderr=subprocess.STDOUT,check=True)
print('Build and local barcode assets complete',flush=True)
