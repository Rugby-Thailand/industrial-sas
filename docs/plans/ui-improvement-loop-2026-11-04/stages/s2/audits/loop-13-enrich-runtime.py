from pathlib import Path
import json,hashlib,subprocess
out=Path('output/ui-loop/s2/loop-13');original=out/'runtime-qa.json';data=json.loads(original.read_text())
source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
assert data['sourceCommit']==source and all(c['pass'] for c in data['browser']['checks']) and len(data['browser']['checks'])==38
backup=out/'runtime-qa-generated.json';assert not backup.exists();backup.write_bytes(original.read_bytes())
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
fields={}
fields['buildId']=Path('.next-build/BUILD_ID').read_text().strip()
attempt_paths=sorted(out.glob('browser-runtime-attempt-*-exit.json'))
attempts=[json.loads(p.read_text()) for p in attempt_paths]
assert attempts and all(a['sourceCommit']==source for a in attempts)
confirmation=out/'inline-help-confirmation'
confirmation_phase=json.loads((confirmation/'phase-result.json').read_text());assert confirmation_phase['exitCode']==0 and confirmation_phase['sourceCommit']==source and confirmation_phase['buildId']==fields['buildId']
fields['backendBinding']={'attempts':attempts,'scopedInlineConfirmation':confirmation_phase,'reconciliation':'Latest executed case/viewport results from the preserved raw attempts. Each receipt binds its actual source/build/backend-ready bytes; no prior-loop runtime is substituted.'}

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
inline=[]
for p in sorted(confirmation.glob('runtime-a2-inline-help-*.json')):
 if p.name.endswith('-geometry.json'):continue
 trace=json.loads(p.read_text());shots=[]
 assert len(trace['observations'])==4
 for obs in trace['observations']:
  png=confirmation/obs['screenshot'];shots.append({'screenshot':str(png),'sha256':sha(png)})
 inline.append({'trace':str(p),'traceSha256':sha(p),'data':trace,'screenshots':shots})
assert len(inline)==4 and all(len(p['screenshots'])==4 for p in inline)
fields['inlineImageHelpEvidence']={'sourceCommit':source,'method':'Actual native Enter/Space disclosure, full unchanged guidance, Tab/ShiftTab plus rectangles, collapsed/expanded with source controls present/absent, same owner through actual unit-type selection/restoration and existing image acceptance; Close then exact-origin Back. No Save/AI action.','traces':inline}
fields['inlineImageHelpEvidence']['confirmation']={'authorization':{'path':str(confirmation/'authorization.json'),'sha256':sha(confirmation/'authorization.json')},'result':{'path':str(confirmation/'result.json'),'sha256':sha(confirmation/'result.json'),'data':json.loads((confirmation/'result.json').read_text())},'postcheck':{'path':str(confirmation/'postcheck.json'),'sha256':sha(confirmation/'postcheck.json'),'data':json.loads((confirmation/'postcheck.json').read_text())},'verification':{'path':str(confirmation/'verification-summary.json'),'sha256':sha(confirmation/'verification-summary.json')},'geometryFiles':[{'path':str(p),'sha256':sha(p)} for p in sorted(confirmation.glob('*-geometry.json'))],'pixelLimits':json.loads((confirmation/'verification-summary.json').read_text())['pixelLimits']}
supplement=Path('output/ui-loop/s2/footer-runtime-loop-13')
phase=json.loads((supplement/'phase-result.json').read_text());post=json.loads((supplement/'postcheck.json').read_text());result=json.loads((supplement/'result.json').read_text())
assert phase['exitCode']==0 and phase['sourceCommit']==source and phase['buildId']==fields['buildId'] and post['mechanicalAcceptance'] and not post['problems']
assert len(result['cases'])==8 and all(c['pass'] and c['contextClosed'] for c in result['cases'])
extra=[]
for c in result['cases']:
 trace=supplement/(c['id']+'.json');png=supplement/(c['id']+'.png');assert json.loads(trace.read_text())==c
 extra.append({'trace':str(trace),'traceSha256':sha(trace),'screenshot':str(png),'screenshotSha256':sha(png),'data':c})
fields['editorReviewFooterEvidence']={'sourceCommit':source,'buildId':fields['buildId'],'method':'Separately coordinator-released current-source eight-case proof: actual row menu pointer/keyboard entry, footer rectangles/Tab/ShiftTab, local draft Keep/Discard/pristine closure, exact-origin next Back; package review query setup and synthetic checkbox only. No Save or Confirm activated.','traces':extra,'authorization':{'path':str(supplement/'authorization.json'),'sha256':sha(supplement/'authorization.json')},'result':{'path':str(supplement/'result.json'),'sha256':sha(supplement/'result.json')},'postcheck':{'path':str(supplement/'postcheck.json'),'sha256':sha(supplement/'postcheck.json'),'mechanicalAcceptance':True},'authReceipt':result['authReceipt'],'limits':result['limits']+['The prior Loop9 FAILED5/8 baseline, fatal and three unrun review variants are unchanged; this separate current-source proof does not relabel them.']}
assert sha(out/'footer-runtime-root-result.json')=='9b386bc0347090ab7990cf7aed4763cd05b857b2b14d1e0858a09f2cadb7c743'
fields['editorReviewFooterEvidence']['rootVerification']={'path':str(out/'footer-runtime-root-result.json'),'sha256':sha(out/'footer-runtime-root-result.json'),'scope':'Filesystem/raw-trace/geometry verification, not independent root pixel inspection; stage direct pixel inspection is separately attributed.'}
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
