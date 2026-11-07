from pathlib import Path
import datetime, hashlib, json, os, subprocess, sys, urllib.request

root=Path.cwd(); frozen=root/'output/ui-loop/s2/loop-9'; out=root/'output/ui-loop/s2/footer-baseline-loop-9'
sha=lambda data:hashlib.sha256(data).hexdigest()
assert not (out/'preflight.json').exists(), 'One baseline only; preserve earlier attempt'
owner=Path('/tmp/industrial-sas-ui-heavy.owner').read_text().strip().split(' ',1)
assert int(owner[0])==os.getppid() and owner[1]==str(root), 'Normal fair heavy lock required'
for model in ['sol','kiro']:
 for g in range(1,7):
  r=json.loads((frozen/f'{model}-g{g}-attempt-1-observer-v2.json').read_text())
  assert r['runnerExitCode']==0 and r['guardCleanupPassed'] and not r.get('validationFailure')
  assert r['runnerIdentityAfter'] is None and r['childIdentityAfter'] is None
sys.path.insert(0,str(frozen))
from audit_frozen_v2 import verify_frozen
before_frozen=verify_frozen(root,frozen)
authorization=json.loads((out/'authorization.json').read_text())
assert before_frozen['sourceCommit']==authorization['source']
for name,expected in authorization['inputs'].items():assert sha((root/name).read_bytes())==expected,name
front=json.loads((frozen/'frontend-receipt.json').read_text())
assert (root/'.next-build/BUILD_ID').read_text().strip()==front['buildId']
identity=subprocess.check_output(['ps','-p',str(front['pid']),'-o','pid=,ppid=,lstart=,command='],text=True).strip()
assert identity.split()==front['identity'].split(), 'Owned frontend identity changed'
cwd=subprocess.check_output(['lsof','-a','-p',str(front['pid']),'-d','cwd','-Fn'],text=True)
assert '\nn'+str(root)+'\n' in '\n'+cwd, 'Frontend cwd mismatch'
listeners=subprocess.check_output(['lsof','-nP','-iTCP:3172','-sTCP:LISTEN','-Fp'],text=True).splitlines()
assert listeners==['p'+str(front['pid'])], 'Unexpected frontend port owner'
probe=json.loads((frozen/'bind-probe-after.json').read_text());asset=probe['results'][0]['asset']
assert asset.startswith('/_next/static/')
with urllib.request.urlopen('http://localhost:3172'+asset,timeout=12) as response:
 assert response.status==200
 served=response.read()
assert sha(served)==sha((root/'.next-build'/asset.removeprefix('/_next/')).read_bytes())
backend=Path('/tmp/industrial-sas-ui-backend-ready.json');before=backend.read_bytes()
(out/'backend-before.json').write_bytes(before)
binding={'sourceCommit':before_frozen['sourceCommit'],'buildId':front['buildId'],'frozenEquality':before_frozen,'frontendIdentity':identity,'frontendCwd':str(root),'asset':asset,'servedAssetSha256':sha(served),'authorizationSha256':sha((out/'authorization.json').read_bytes()),'helperSha256':sha((out/'probe.mjs').read_bytes()),'wrapperSha256':sha(Path(__file__).read_bytes()),'existingRuntimeHelperSha256':sha((root/'scripts/ui-loop/stage2/runtime.mjs').read_bytes()),'backendBeforeSha256':sha(before),'authBudget':'One ticket create and at most one owned session revoke; no retry or remote readback added.','startedAt':datetime.datetime.now(datetime.timezone.utc).isoformat()}
with (out/'preflight.json').open('x') as f:json.dump(binding,f,indent=2);f.write('\n')
command=['node',str(out/'probe.mjs')]
with (out/'phase.log').open('x') as log:result=subprocess.run(command,stdout=log,stderr=subprocess.STDOUT)
after=backend.read_bytes();(out/'backend-after.json').write_bytes(after)
receipt={**binding,'exitCode':result.returncode,'finishedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'backendAfterSha256':sha(after),'frozenEqualityAfter':verify_frozen(root,frozen)}
if (out/'result.json').exists():
 r=json.loads((out/'result.json').read_text());receipt.update(cases=len(r['cases']),orderPassed=sum(bool(c.get('orderPass')) for c in r['cases']),closurePassed=sum(bool(c.get('closurePass')) for c in r['cases']),fatal=r['fatal'])
with (out/'phase-result.json').open('x') as f:json.dump(receipt,f,indent=2);f.write('\n')
print(json.dumps({k:receipt.get(k) for k in ['exitCode','cases','orderPassed','closurePassed','fatal']}),flush=True)
raise SystemExit(result.returncode)
