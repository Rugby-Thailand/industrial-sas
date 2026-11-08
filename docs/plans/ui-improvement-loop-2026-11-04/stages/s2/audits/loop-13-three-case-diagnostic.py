from pathlib import Path
import json,hashlib,subprocess,os,time
out=Path('output/ui-loop/s2/loop-13');sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
with (out/'three-case-diagnostic-claim.json').open('x') as f:json.dump({'onceOnly':True,'claimedAt':time.time(),'pid':os.getpid()},f)
auth=out/'root-three-case-diagnostic-disposition.json';assert sha(auth)=='f2630424ebca0193137896d8975ff89fa8c877b66e48637a647166d24b4a1e02'
a=json.loads(auth.read_text());assert subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()==a['sourceCommit']
for name,h in a['preservedAttemptBindings'].items():assert sha(out/name)==h,name
for c in a['cases']:assert sha(c['file'])==c['sourceSha256']
proposal=json.loads((out/'focused-diagnostic-proposal.json').read_text())
assert set(proposal['exactCases'])=={c['fullTitle'] for c in a['cases']}
files=json.loads((out/'focused-attempt-1-source.json').read_text())['files']
files.update({str(p):sha(p) for p in Path('.').glob('vitest*.ts')})
assert all(sha(f)==h for f,h in files.items())
command=proposal['command'];start=time.monotonic()
with (out/'focused-diagnostic-attempt-2-source.json').open('x') as f:json.dump(files,f,indent=2);f.write('\n')
with (out/'focused-diagnostic-attempt-2.log').open('x') as log:r=subprocess.run(command,env={**os.environ,'VITEST_MAX_WORKERS':'1'},stdout=log,stderr=subprocess.STDOUT)
after={f:sha(f) for f in files};report=json.loads((out/'focused-diagnostic-attempt-2.json').read_text());executed=[{'file':t['name'],'title':c['fullName'],'status':c['status'],'durationMs':c['duration']} for t in report['testResults'] for c in t['assertionResults'] if c['status'] not in ['pending','skipped','todo','disabled']]
receipt={'authorizationSha256':sha(auth),'sourceCommit':a['sourceCommit'],'command':command,'environment':{'VITEST_MAX_WORKERS':'1'},'exitCode':r.returncode,'seconds':time.monotonic()-start,'sourceEqual':files==after,'executed':executed,'unselected':report['numPendingTests'],'originalFailed567of570Preserved':True,'noAutomaticFollowUp':True}
with (out/'focused-diagnostic-attempt-2-exit.json').open('x') as f:json.dump(receipt,f,indent=2);f.write('\n')
assert files==after
assert {(c['file'],c['title']) for c in executed}=={(c['file'],c['fullTitle']) for c in a['cases']}
assert len(executed)==3
print(json.dumps({'exitCode':r.returncode,'executed':executed,'unselected':report['numPendingTests'],'sourceEqual':True}),flush=True)
raise SystemExit(r.returncode)
