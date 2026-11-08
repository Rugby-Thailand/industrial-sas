from pathlib import Path
import hashlib,json,subprocess
out=Path('output/ui-loop/s2/loop-13');ready=json.loads((out/'source-ready.json').read_text());manifest=json.loads(Path('docs/plans/ui-improvement-loop-2026-11-04/stages/s2/screens.json').read_text());data=json.loads((out/'captures.json').read_text())
source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip();assert source==ready['sourceCommit']
expected={f"{s['id']}__{locale}-{view}-{theme}" for s in manifest['screens'] for view in s.get('viewports',['mobile','desktop']) for locale,theme in [('th','light'),('en','dark')]}
actual=[r['name'] for r in data['results']];assert len(actual)==len(set(actual)), 'Duplicate capture records'
assert set(actual)==expected,(sorted(expected-set(actual)),sorted(set(actual)-expected))
issues=[];artifacts={}
for r in data['results']:
 bad=[v for v in r.get('axe',[]) if v.get('impact') in ['serious','critical']]
 if r.get('error') or r.get('overflowPx',0)>0 or bad or r.get('consoleErrors'):issues.append(r)
 for ext in ['.png','.aria.yml']:
  p=out/(r['name']+ext);b=p.read_bytes();assert b and (ext!='.png' or b.startswith(b'\x89PNG\r\n\x1a\n'))
  artifacts[p.name]=hashlib.sha256(b).hexdigest()
receipts=[]
for p in sorted(out.glob('capture-batch-*-complete.json')):
 r=json.loads(p.read_text());assert r['sourceCommit']==source and r['buildId']==Path('.next-build/BUILD_ID').read_text().strip()
 receipts.append({'path':p.name,'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'exitCode':r['exitCode'],'definitions':r['definitions'],'backendBeforeSha256':r['backendBeforeSha256'],'backendAfterSha256':r['backendAfterSha256']})
assert len(expected)==70 and len(manifest['screens'])==26
report={'sourceCommit':source,'buildId':Path('.next-build/BUILD_ID').read_text().strip(),'captures':len(actual),'definitions':len(manifest['screens']),'issues':len(issues),'issueDetails':issues,'phaseReceipts':receipts,'captureFiles':artifacts,'limits':['Automated overflow/serious-critical axe/console/capture checks only; actual images still require visual inspection and independent audits.','Earlier loop pixels and failed attempts are not substituted for current-source captures.','Admin/emulated hardware only; real package assignment CLOSED/unexecuted.']}
with (out/'capture-current-source-verification.json').open('x') as f:json.dump(report,f,indent=2);f.write('\n')
print(json.dumps({k:report[k] for k in ['captures','definitions','issues']}));assert not issues
