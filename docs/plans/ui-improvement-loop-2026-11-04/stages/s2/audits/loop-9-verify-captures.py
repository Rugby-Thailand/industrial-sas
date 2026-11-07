from pathlib import Path
import json,hashlib,subprocess
out=Path('output/ui-loop/s2/loop-9');d=json.loads((out/'captures.json').read_text());plan=json.loads((out/'capture-plan.json').read_text());source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip();build=Path('.next-build/BUILD_ID').read_text().strip()
assert len(d['results'])==68 and len({r['name'] for r in d['results']})==68
assert {r['screen'] for r in d['results']}=={s for b in plan['batches'] for s in b['definitions']}
assert not [r['name'] for r in d['results'] if r.get('error') or r['overflowPx']>0 or r['consoleErrors'] or any(a['impact'] in ['serious','critical'] for a in r['axe'])]
receipts=[]
for n,attempt in [(1,1),(2,1),(3,1),(3,2),(4,1)]:
 stem=f'capture-batch-{n}'+(f'-attempt-{attempt}' if attempt>1 else '')
 r=json.loads((out/f'{stem}-complete.json').read_text());assert r['sourceCommit']==source and r['buildId']==build and r['exitCode']==(1 if (n,attempt)==(3,1) else 0)
 receipts.append({'path':f'{stem}-complete.json','sha256':hashlib.sha256((out/f'{stem}-complete.json').read_bytes()).hexdigest(),'exitCode':r['exitCode'],'definitions':r['definitions'],'backendBeforeSha256':r['backendBeforeSha256'],'backendAfterSha256':r['backendAfterSha256']})
prior=json.loads((out/'capture-batch-3-attempt-1-preserved/captures.json').read_text())
retry_names={'scan-editor-dirty-guard__en-mobile-dark','scan-editor-dirty-guard__en-desktop-dark'}
current={r['name']:r for r in d['results']}
for r in prior['results']:
 if r['name'] not in retry_names: assert current[r['name']]==r, 'Unrelated prior capture overwritten'
assert [r['name'] for r in prior['results'] if r.get('error')]==['scan-editor-dirty-guard__en-desktop-dark']
artifacts={}
for r in d['results']:
 for suffix in ['.png','.aria.yml']:
  p=out/(r['name']+suffix);artifacts[p.name]=hashlib.sha256(p.read_bytes()).hexdigest()
receipt={'sourceCommit':source,'buildId':build,'captures':68,'definitions':26,'issues':0,'phaseReceipts':receipts,'retryReconciliation':{'preservedAttempt':'capture-batch-3-attempt-1-preserved','failed':'scan-editor-dirty-guard__en-desktop-dark','retryNames':sorted(retry_names),'other62PriorResultsPreserved':True,'cause':'Unknown menu click timeout; failed PNG shows menu open. Identical selectors/timeouts/source; retry passed.'},'artifacts':artifacts,'limits':['Automated overflow/serious-critical axe/console and capture execution checks; not independent scores or complete runtime/hardware evidence.','Prior Loop8 captures remain unchanged and are not counted as current-source evidence.','Package assignment remains CLOSED/unexecuted.']}
with (out/'capture-current-source-verification.json').open('x') as f:json.dump(receipt,f,indent=2);f.write('\n')
print('68/68 captures on current source; zero reported capture/overflow/serious-critical axe/console issues')
