from pathlib import Path
import datetime, hashlib, json, os, subprocess, sys, urllib.request, traceback
from listener_parser import sole_listener_owner

root=Path.cwd(); frozen=root/'output/ui-loop/s2/loop-9'; out=root/'output/ui-loop/s2/footer-baseline-loop-9'
sha=lambda data:hashlib.sha256(data).hexdigest()
claim={'attempt':2,'claimedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'pid':os.getpid(),'wrapperSha256':sha(Path(__file__).read_bytes())}
with (out/'attempt-2-permanent-claim.json').open('x') as f:
 json.dump(claim,f,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
diagnostics={'attempt':2,'steps':[],'failure':None}
with (out/'attempt-2-diagnostics.json').open('x') as f:json.dump(diagnostics,f,indent=2)
def persist():
 (out/'attempt-2-diagnostics.json').write_text(json.dumps(diagnostics,indent=2)+'\n')
def observe(command):
 result=subprocess.run(command,text=True,capture_output=True)
 diagnostics['steps'].append({'command':command,'exitCode':result.returncode,'stdout':result.stdout,'stderr':result.stderr});persist()
 return result
try:
 for name in ['preflight.json','phase.log','phase-result.json','result.json','auth-cleanup.json','private-ticket-owner.json','private-session-owner.json','backend-before.json','backend-after.json']:
  assert not (out/name).exists(), 'Original/probe artifact exists: '+name
 recovery=json.loads((out/'recovery-authorization.json').read_text())
 assert sha((out/'recovery-authorization.json').read_bytes())=='448d67bb1b65d9f5e9f26b2d61fac45b02309ef6065bbfa52787a4064dd40b7e'
 for name,expected in recovery['inputHashes'].items():assert sha((root/name).read_bytes())==expected,name
 parser_auth=json.loads((out/'listener-parser-authorization.json').read_text())
 assert sha((out/'listener_parser.py').read_bytes())==parser_auth['parserSha256']
 preparation=json.loads((out/'attempt-2-preparation.json').read_text())
 for name,expected in preparation['bindings'].items():assert sha((out/name).read_bytes())==expected,name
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
 front=json.loads((out/'recovery-frontend-receipt.json').read_text())
 assert front['sourceCommit']==recovery['source'] and front['buildId']==recovery['buildId']
 assert (root/'.next-build/BUILD_ID').read_text().strip()==front['buildId']
 identity_result=observe(['ps','-p',str(front['pid']),'-o','pid=,ppid=,lstart=,command='])
 assert identity_result.returncode==0
 identity=identity_result.stdout.strip()
 assert identity.split()==front['identity'].split(), 'Owned frontend identity changed'
 cwd_result=observe(['lsof','-a','-p',str(front['pid']),'-d','cwd','-Fn'])
 assert cwd_result.returncode==0
 cwd=cwd_result.stdout
 assert '\nn'+str(root)+'\n' in '\n'+cwd, 'Frontend cwd mismatch'
 listeners=observe(['lsof','-nP','-iTCP:3172','-sTCP:LISTEN','-Fp'])
 assert sole_listener_owner(listeners.returncode,listeners.stdout,front['pid']), 'Unexpected frontend port owner'
 executable=observe(['lsof','-a','-p',str(front['pid']),'-d','txt','-Fn'])
 assert executable.returncode==0
 expected_executable=next(x['stdout'] for x in front['checks'] if x['command']==executable.args)
 assert executable.stdout==expected_executable, 'Frontend executable identity changed'
 probe=json.loads((frozen/'bind-probe-after.json').read_text());asset=probe['results'][0]['asset']
 assert asset.startswith('/_next/static/')
 with urllib.request.urlopen('http://localhost:3172'+asset,timeout=12) as response:
  assert response.status==200
  served=response.read()
 assert sha(served)==sha((root/'.next-build'/asset.removeprefix('/_next/')).read_bytes())
 backend=Path('/tmp/industrial-sas-ui-backend-ready.json');before=backend.read_bytes()
 (out/'backend-before.json').write_bytes(before)
 binding={'sourceCommit':before_frozen['sourceCommit'],'buildId':front['buildId'],'frozenEquality':before_frozen,'frontendIdentity':identity,'frontendCwd':str(root),'asset':asset,'servedAssetSha256':sha(served),'authorizationSha256':sha((out/'authorization.json').read_bytes()),'helperSha256':sha((out/'probe.mjs').read_bytes()),'wrapperSha256':sha(Path(__file__).read_bytes()),'existingRuntimeHelperSha256':sha((root/'scripts/ui-loop/stage2/runtime.mjs').read_bytes()),'backendBeforeSha256':sha(before),'authBudget':'One ticket create and at most one owned session revoke; no retry or remote readback added.','startedAt':datetime.datetime.now(datetime.timezone.utc).isoformat()}
 binding.update(attempt=2,recoveryAuthorizationSha256=sha((out/'recovery-authorization.json').read_bytes()),recoveryFrontendSha256=sha((out/'recovery-frontend-receipt.json').read_bytes()),parserAuthorizationSha256=sha((out/'listener-parser-authorization.json').read_bytes()),preparationSha256=sha((out/'attempt-2-preparation.json').read_bytes()),originalFailureSha256=sha((out/'preflight-attempt-1-failure.json').read_bytes()))
 with (out/'preflight-attempt-2.json').open('x') as f:json.dump(binding,f,indent=2);f.write('\n')
 command=['node',str(out/'probe.mjs')]
 with (out/'phase-attempt-2.log').open('x') as log:result=subprocess.run(command,stdout=log,stderr=subprocess.STDOUT)
 after=backend.read_bytes();(out/'backend-after.json').write_bytes(after)
 receipt={**binding,'exitCode':result.returncode,'finishedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'backendAfterSha256':sha(after),'frozenEqualityAfter':verify_frozen(root,frozen)}
 if (out/'result.json').exists():
  r=json.loads((out/'result.json').read_text());receipt.update(cases=len(r['cases']),orderPassed=sum(bool(c.get('orderPass')) for c in r['cases']),closurePassed=sum(bool(c.get('closurePass')) for c in r['cases']),fatal=r['fatal'])
 with (out/'phase-result-attempt-2.json').open('x') as f:json.dump(receipt,f,indent=2);f.write('\n')
 print(json.dumps({k:receipt.get(k) for k in ['exitCode','cases','orderPassed','closurePassed','fatal']}),flush=True)
 raise SystemExit(result.returncode)
except BaseException as error:
 if not isinstance(error,SystemExit) or error.code not in (None,0):
  diagnostics['failure']={'type':type(error).__name__,'message':str(error),'traceback':traceback.format_exc(),'at':datetime.datetime.now(datetime.timezone.utc).isoformat()};persist()
 raise
finally:
 diagnostics['finishedAt']=datetime.datetime.now(datetime.timezone.utc).isoformat();persist()
