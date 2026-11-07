from pathlib import Path
import json,subprocess,hashlib,sys,datetime
p=Path('output/ui-loop/s2/loop-9');n=3;phase={'definitions':['scan-editor-dirty-guard'],'command':['python3','/tmp/industrial-ui-heavy.py','node','scripts/ui-loop/stage2/capture.mjs','--loop','9','--only','scan-editor-dirty-guard','--variants','en-dark']}
source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip();expected=json.loads((p/'source-ready.json').read_text())['sourceCommit'];assert source==expected
assert not subprocess.check_output(['git','diff','--name-only','HEAD','--','src','messages','convex'])
front=json.loads((p/'frontend-receipt.json').read_text());assert front['sourceCommit']==source
assert Path('.next-build/BUILD_ID').read_text().strip()==front['buildId']
attempt=2
stem=f'capture-batch-{n}'+(f'-attempt-{attempt}' if attempt>1 else '')
receipt=p/f'{stem}-complete.json';assert not receipt.exists(),'Preserve prior attempt'
backend=Path('/tmp/industrial-sas-ui-backend-ready.json');before=backend.read_bytes();(p/f'{stem}-backend-before.json').write_bytes(before)
probe=json.loads((p/'bind-probe-after.json').read_text())
assert all(r.get('status')==200 for r in probe['results']), 'Require successful ticket-free default binding verification'
asset=probe['results'][0]['asset'];assert asset.startswith('/_next/static/')
import urllib.request
with urllib.request.urlopen('http://localhost:3172'+asset,timeout=12) as response:
 assert response.status==200
 served=response.read()
local=Path('.next-build')/asset.removeprefix('/_next/')
assert hashlib.sha256(served).digest()==hashlib.sha256(local.read_bytes()).digest(), 'Served build asset mismatch'
(p/f'{stem}-asset-verification.json').write_text(json.dumps({'asset':asset,'status':200,'servedAndBuildSha256':hashlib.sha256(served).hexdigest(),'bytes':len(served),'sourceCommit':source,'buildId':front['buildId'],'authCalls':0},indent=2)+'\n')
command=phase['command'][2:];assert command[0]=='node'
start=datetime.datetime.now(datetime.timezone.utc).isoformat()
with (p/f'{stem}.log').open('w') as log:r=subprocess.run(command,stdout=log,stderr=subprocess.STDOUT)
after=backend.read_bytes();(p/f'{stem}-backend-after.json').write_bytes(after)
receipt.write_text(json.dumps({'sourceCommit':source,'buildId':front['buildId'],'command':command,'definitions':phase['definitions'],'startedAt':start,'finishedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'exitCode':r.returncode,'backendBeforeSha256':hashlib.sha256(before).hexdigest(),'backendAfterSha256':hashlib.sha256(after).hexdigest(),'packageAssignment':'CLOSED/unexecuted'},indent=2)+'\n')
print(f'Batch {n} exit {r.returncode}',flush=True)
raise SystemExit(r.returncode)
