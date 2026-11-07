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
  groups.append({'model':model,'group':g,'rawSha256':sha(rawpath),'accessReceipt':accesspath.name,'accessReceiptSha256':sha(accesspath),'processReceipt':f'{model}-g{g}-attempt-1-observer-v2.json','exitCode':0,'ownedCleanupPassed':True,'knownFinalGateIneligible':ineligible,'access':access})
  for s in raw['screens']:
   scoreds=byid[s['id']];assert s['dimensions']==scoreds['dimensions'] and len(s['findings'])==len(scoreds['findings'])
   for f,sf in zip(s['findings'],scoreds['findings']):
    assert f=={k:v for k,v in sf.items() if k!='id'}
    findings.append({'rawIndex':len(findings),'id':sf['id'],'auditor':label,'group':g,'screen':s['id'],**f})
with (p/'raw-triage-index.json').open('x') as f:json.dump(findings,f,ensure_ascii=False,indent=2);f.write('\n')
scores=json.loads((p/'score-phase-receipt.json').read_text())['results']
assessment={'sourceCommit':equality['sourceCommit'],'assessedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'frozenEquality':equality,'groups':groups,'assessment':'All12processes completed with owned cleanup; retain known blind/input failures separately from deterministic numeric scores. Scores/findings are not edited to repair protocol.','limits':['Kirog3 disclosed prior-audit excerpts from a repository-wide search; final-gate ineligible.','Kirog5 omitted mandatory historyTrace/urls from most of the runtime companion and substituted a projection; final-gate ineligible.','Other groups attest mandatory content reads; some Kiro paths are abbreviated. Retain per-group exact access format and observational limits.','Tool-log absence is not proof of no other writes or full observation of every read.','Actual package assignment pending/completion remains CLOSED/unexecuted.','Admin/emulated camera/viewport, physical keyboard/field and remoteClerkrevocationreadback limitations remain.'],'stageGatePassed':False,'scoreGate':scores,'rawFindingCount':len(findings),'noNewAuthOrBackendActivityDuringAuditAssessment':True}
with (p/'protocol-assessment.json').open('x') as f:json.dump(assessment,f,ensure_ascii=False,indent=2);f.write('\n')
print(json.dumps({'findings':len(findings),'ineligibleGroups':[(g['model'],g['group']) for g in groups if g['knownFinalGateIneligible']],'stageGatePassed':False},indent=2))
