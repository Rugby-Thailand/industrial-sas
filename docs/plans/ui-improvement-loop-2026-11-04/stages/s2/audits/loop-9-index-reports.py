from pathlib import Path
import json,hashlib,datetime
from audit_frozen_v2 import verify_frozen
p=Path(__file__).resolve().parent;root=Path.cwd();equality=verify_frozen(root,p);sha=lambda f:hashlib.sha256(f.read_bytes()).hexdigest()
findings=[];groups=[]
for model,label in [('sol','sol'),('kiro','opus')]:
 scored=json.loads((p/f'audit-{label}.json').read_text());byid={s['id']:s for s in scored['screens']};assert len(byid)==26
 for g in range(1,7):
  rawpath=p/f'raw-{label}-g{g}.json';raw=json.loads(rawpath.read_text());process=json.loads((p/f'{model}-g{g}-attempt-1-observer-v2.json').read_text());accesspath=p/f'{model}-g{g}-access-receipt.json';access=json.loads(accesspath.read_text())
  assert process['runnerExitCode']==0 and process['guardCleanupPassed'] and not process.get('validationFailure') and process['runnerIdentityAfter'] is None and process['childIdentityAfter'] is None
  assert access['rawSha256']==sha(rawpath)
  ineligible=access.get('finalGateEligible') is False
  groups.append({'model':model,'group':g,'rawSha256':sha(rawpath),'accessReceipt':accesspath.name,'accessReceiptSha256':sha(accesspath),'processReceipt':f'{model}-g{g}-attempt-1-observer-v2.json','exitCode':0,'ownedCleanupPassed':True,'knownFinalGateIneligible':ineligible,'finalGateEligibility':access.get('finalGateEligible'),'access':access})
  for s in raw['screens']:
   scoreds=byid[s['id']];assert s['dimensions']==scoreds['dimensions'] and len(s['findings'])==len(scoreds['findings'])
   for f,sf in zip(s['findings'],scoreds['findings']):
    assert f=={k:v for k,v in sf.items() if k!='id'}
    findings.append({'rawIndex':len(findings),'id':sf['id'],'auditor':label,'group':g,'screen':s['id'],**f})
with (p/'raw-triage-index.json').open('x') as f:json.dump(findings,f,ensure_ascii=False,indent=2);f.write('\n')
scores=json.loads((p/'score-phase-receipt.json').read_text())['results']
assessment={'sourceCommit':equality['sourceCommit'],'assessedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'frozenEquality':equality,'groups':groups,'assessment':'All12processes completed with owned cleanup; retain known blind/input failures separately from deterministic numeric scores. Scores/findings are not edited to repair protocol.', 'limits':['Kirog1 disclosed output/*.png wildcard hashing beyond exact assigned evidence paths; root confirmed finalGateEligible=false. Hashing reads file bytes if executed; the disclosure does not establish visual inspection of unassigned PNGs or prior-audit contamination.','Kirog3 disclosed hash-command exposure of extra frozen audit-runner filenames outside exact mandatory paths; final-gate ineligible, with no inferred prior-score or unassigned pixel exposure.','Kirog4 disclosed wc -l *.aria.yml over additional output paths; final-gate ineligible. Reversed image-batch association uncertainty retained separately.','Kirog6 disclosed wc over output JSONs and a hash glob including a failed PNG outside its evidence set; final-gate ineligible. Exposure of names/sizes/digests does not establish content/pixel inspection.','Kirog2 disclosed an incidental prototype HTML excerpt within permitted src/ search; its receipt retains eligibility uncertainty and abbreviated attestation paths.','Every remaining per-group access receipt is retained in full, including any later mandatory-input/protocol failure; numeric scores never repair protocol.','Tool-log absence is not proof of no other writes or full observation of every read.','Actual package assignment pending/completion remains CLOSED/unexecuted.','Admin/emulated camera/viewport, physical keyboard/field and remote Clerk revocation readback limitations remain.'],'stageGatePassed':False,'scoreGate':scores,'rawFindingCount':len(findings),'noNewAuthOrBackendActivityDuringAuditAssessment':True}
with (p/'protocol-assessment.json').open('x') as f:json.dump(assessment,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps({'findings':len(findings),'ineligibleGroups':[(g['model'],g['group']) for g in groups if g['knownFinalGateIneligible']],'stageGatePassed':False},indent=2))
