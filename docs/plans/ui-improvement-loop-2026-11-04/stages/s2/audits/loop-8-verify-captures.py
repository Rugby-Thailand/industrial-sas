from pathlib import Path
import json,hashlib,subprocess
out=Path('output/ui-loop/s2/loop-8');d=json.loads((out/'captures.json').read_text());plan=json.loads((out/'capture-plan.json').read_text());source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip();build=Path('.next-build/BUILD_ID').read_text().strip()
assert len(d['results'])==68 and len({r['name'] for r in d['results']})==68
assert {r['screen'] for r in d['results']}=={s for b in plan['batches'] for s in b['definitions']}
assert not [r['name'] for r in d['results'] if r.get('error') or r['overflowPx']>0 or r['consoleErrors'] or any(a['impact'] in ['serious','critical'] for a in r['axe'])]
receipts=[]
for n,attempt in [(1,1),(2,2),(3,2),(4,1)]:
 stem=f'capture-batch-{n}'+(f'-attempt-{attempt}' if attempt>1 else '')
 r=json.loads((out/f'{stem}-complete.json').read_text());assert r['sourceCommit']==source and r['buildId']==build and r['exitCode']==0
 receipts.append({'path':f'{stem}-complete.json','sha256':hashlib.sha256((out/f'{stem}-complete.json').read_bytes()).hexdigest(),'backendBeforeSha256':r['backendBeforeSha256'],'backendAfterSha256':r['backendAfterSha256']})
artifacts={}
for r in d['results']:
 for suffix in ['.png','.aria.yml']:
  p=out/(r['name']+suffix);artifacts[p.name]=hashlib.sha256(p.read_bytes()).hexdigest()
receipt={'sourceCommit':source,'buildId':build,'captures':68,'definitions':26,'issues':0,'phaseReceipts':receipts,'artifacts':artifacts,'limits':['Automated overflow/serious-critical axe/console and capture execution checks; not independent scores or complete runtime/hardware evidence.','Prior sourcea18 attempts remain archived and are not counted as current-source captures.','Package assignment remains CLOSED/unexecuted.']}
with (out/'capture-current-source-verification.json').open('x') as f:json.dump(receipt,f,indent=2);f.write('\n')
print('68/68 captures on current source; zero reported capture/overflow/serious-critical axe/console issues')
