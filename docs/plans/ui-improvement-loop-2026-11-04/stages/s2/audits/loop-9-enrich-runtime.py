from pathlib import Path
import json,hashlib,subprocess
out=Path('output/ui-loop/s2/loop-9');original=out/'runtime-qa.json';data=json.loads(original.read_text())
source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
assert data['sourceCommit']==source and all(c['pass'] for c in data['browser']['checks']) and len(data['browser']['checks'])==34
backup=out/'runtime-qa-generated.json';assert not backup.exists();backup.write_bytes(original.read_bytes())
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
fields={}
fields['buildId']=Path('.next-build/BUILD_ID').read_text().strip()
attempts=[json.loads((out/f'browser-runtime-attempt-{n}-exit.json').read_text()) for n in [1,2]]
assert [a['exitCode'] for a in attempts]==[1,0] and all(a['sourceCommit']==source for a in attempts)
fields['backendBinding']={'attempts':attempts,'reconciliation':'Attempt1 32/34; both initial-open expectations stale against approved collapsed default. Narrow attempt2 corrected precondition and retained all history/draft assertions. Latest executed case+viewport results all pass; raw failure/old helper preserved.','correction':json.loads((out/'runtime-disclosure-precondition-correction.json').read_text())}

fields['packageAssignment']={'status':'CLOSED/unexecuted','currentEvidence':'Package presentation, resolve/reject feedback, Back/Close and retained draft only; actual assignment pending/completion remains required before final gate.'}
fields['deletePendingEvidence']=[c for c in data['callerCases'] if c['case']=='prevents repeated confirmation and dismissal while deletion is pending']
assert len(fields['deletePendingEvidence'])==1 and fields['deletePendingEvidence'][0]['status']=='passed'
traces=[]
for p in sorted(out.glob('runtime-a1-footer-*.json')):
 png=p.with_suffix('.png');assert png.exists()
 traces.append({'trace':str(p),'traceSha256':sha(p),'screenshot':str(png),'screenshotSha256':sha(png),'data':json.loads(p.read_text())})
assert len(traces)==12
fields['footerEvidence']={'sourceCommit':source,'method':'Executed real component footer Tab/ShiftTab and getBoundingClientRect assertions after animations; explicit first-footer focus. Raw JSON and original PNG files are retained.','traces':traces}
packages=[]
for p in sorted(out.glob('runtime-a1-package-footer-*.json')):
 width=p.stem.rsplit('-',1)[-1];png=out/f'runtime-a1-package-feedback-{width}.png'
 packages.append({'trace':str(p),'traceSha256':sha(p),'screenshot':str(png),'screenshotSha256':sha(png),'data':json.loads(p.read_text())})
assert len(packages)==2
fields['packageFeedbackEvidence']={'sourceCommit':source,'method':'Actual accepted then rejected code while retained identity/count remains, footer Tab and control geometry; no assignment.', 'traces':packages}
photos=[]
for p in sorted(out.glob('runtime-a1-photo-reach-*.json')):
 trace=json.loads(p.read_text());shots=[]
 for obs in trace['observations']:
  png=out/obs['screenshot'];shots.append({'screenshot':str(png),'sha256':sha(png)})
 photos.append({'trace':str(p),'traceSha256':sha(p),'data':trace,'screenshots':shots})
assert len(photos)==2 and all(len(p['screenshots'])==2 for p in photos)
fields['photoViewportEvidence']={'sourceCommit':source,'method':'Normal emulated phone viewport at scrollY0, actual control rectangles before and after one retained photo; no AI request or physical hardware claim.','traces':photos}
limits=[
'Package assignment pending/completion has not been executed; coordinator fixture window remains CLOSED.',
'Deletion pending protection is established by the mocked caller regression named in deletePendingEvidence; no live deletion was submitted solely to prove footer order.',
'Current runtime attempts Clerk session revocation when a session ID is established; remote revocation readback is not verified. Process exit does not establish revocation.',
'Historical Loop6 first authentication failure has unknown exact ticket/session cleanup; it remains separate from current browser closure and must not be relabelled revoked.'
]
assert all(k not in data for k in fields)
data.update(fields);data['limits'].extend(limits)
original.write_text(json.dumps(data,indent=2)+'\n')
reversed_data=json.loads(original.read_text())
for k in fields:reversed_data.pop(k)
assert reversed_data['limits'][-4:]==limits;del reversed_data['limits'][-4:]
assert reversed_data==json.loads(backup.read_text())
(out/'runtime-enrichment-verification.json').write_text(json.dumps({'generatedOriginal':str(backup),'generatedOriginalSha256':sha(backup),'enrichedOriginalSha256':sha(original),'addedTopLevelFields':list(fields),'appendedLimits':limits,'recursiveEqualityAfterReversal':True,'rawCallerBrowserEvidenceUnchanged':True},indent=2)+'\n')
print('Added exact current raw traces and explicit limitations; original generated evidence preserved')
