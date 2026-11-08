from pathlib import Path
import copy,json,hashlib
out=Path('output/ui-loop/s2/loop-13');phase=out/'inline-help-confirmation';original=out/'runtime-qa.json';raw=original.read_bytes();data=json.loads(raw)
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
result=json.loads((phase/'result.json').read_text());verification=json.loads((phase/'verification-summary.json').read_text())
assert len(result['cases'])==4 and all(c['pass'] and c['contextClosed'] for c in result['cases']) and not result['fatal']
assert json.loads((phase/'postcheck.json').read_text())['mechanicalAcceptance']
assert len(data['browser']['checks'])==38 and sum(c['pass'] for c in data['browser']['checks'])==35
backup=out/'runtime-qa-before-inline-confirmation.json';backup.open('xb').write(raw)
changes=[];before_browser=copy.deepcopy(data['browser']);before_attempts=copy.deepcopy(data['browserAttempts'])
for c in result['cases']:
 name=f"Ticket inline image help {c['locale']}: native keys, full guidance, source order, retained owner and exact Back"
 indices=[i for i,old in enumerate(data['browser']['checks']) if old['case']==name and old['width']==c['width']];assert len(indices)==1
 index=indices[0];old=data['browser']['checks'][index];proof=json.loads((phase/c['proof']).read_text())
 updated={'case':name,'width':c['width'],'pass':c['pass'],'screenshot':f"inline-help-confirmation/{proof['observations'][-1]['screenshot']}",'screenshotScope':'Source-present expanded state before closure; exact-origin Back is verified separately in the raw trace.','consoleErrors':c['consoleErrors'],'historyTrace':c['historyTrace'],'rawCase':{'path':str(phase/(c['id']+'.json')),'sha256':sha(phase/(c['id']+'.json')),'data':c},'proof':{'path':str(phase/c['proof']),'sha256':sha(phase/c['proof'])}}
 data['browser']['checks'][index]=updated
 changes.append({'index':index,'case':name,'width':c['width'],'previous':old,'currentRawCase':updated['rawCase']['path'],'currentRawCaseSha256':updated['rawCase']['sha256']})
assert sum(c['pass'] for c in data['browser']['checks'])==38
assert all(old==new for i,(old,new) in enumerate(zip(before_browser['checks'],data['browser']['checks'])) if i not in [x['index'] for x in changes])
data['browser']['attempt']='Original1 plus separately authorized four-case inline confirmation'
data['browser']['reconciliation']='34 original passing cases retained exactly; four current inline-help cases from scoped confirmation. Original35/38 remains failed; no full38 rerun, no cause inferred.'
data['browserAttempts'].append('inline-help-confirmation/result.json')
data['browserReconciliation']={'source':data['sourceCommit'],'originalSnapshot':str(backup),'originalSnapshotSha256':sha(backup),'originalRawReport':'browser-runtime-attempt-1.json','originalRawReportSha256':sha(out/'browser-runtime-attempt-1.json'),'currentResult':str(phase/'result.json'),'currentResultSha256':sha(phase/'result.json'),'changes':changes,'retainedUnchanged':34,'currentInlineCases':4,'notSingleCleanRun':True,'limits':verification['pixelLimits']}
original.write_text(json.dumps(data,indent=2)+'\n')
reverse=copy.deepcopy(data);reverse['browser']=before_browser;reverse['browserAttempts']=before_attempts;reverse.pop('browserReconciliation');assert reverse==json.loads(raw)
receipt={'originalSnapshot':str(backup),'originalSnapshotSha256':sha(backup),'reconciledSha256':sha(original),'changedCaseIndices':[c['index'] for c in changes],'retainedOriginalCases':34,'newScopedCases':4,'reconciledPassingCases':38,'originalStillFailed':'35/38','replacementRule':'Exact literal original case and width matched to explicit raw locale/width','reverseToOriginalEqual':True,'onlyChangedTopLevelFields':['browser','browserAttempts'],'addedTopLevelFields':['browserReconciliation'],'rawAttemptUnchanged':sha(out/'browser-runtime-attempt-1.json')==data['browserReconciliation']['originalRawReportSha256']}
(out/'runtime-inline-reconciliation.json').open('x').write(json.dumps(receipt,indent=2)+'\n')
print('Reconciled34+4; original35/38 preserved; exact reversal checked.')
