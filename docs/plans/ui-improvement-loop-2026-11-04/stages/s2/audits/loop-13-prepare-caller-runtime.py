"""Offline preparation only: reconcile exact executed assertion identities, not skipped cases."""
from pathlib import Path
import json,hashlib,subprocess,re,copy
out=Path('output/ui-loop/s2/loop-13');root=Path.cwd();sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip();assert source==json.loads((out/'source-ready.json').read_text())['sourceCommit']
assert not (out/'runtime-qa.json').exists()
first=json.loads((out/'focused-attempt-1.json').read_text());second=json.loads((out/'focused-diagnostic-attempt-2.json').read_text());a=json.loads((out/'focused-attempt-1-command.json').read_text());b=json.loads((out/'focused-diagnostic-attempt-2-exit.json').read_text())
assert a['exitCode']==1 and b['exitCode']==0 and b['sourceEqual']
latest={(s['name'],c['fullName']):(s,c,1) for s in first['testResults'] for c in s['assertionResults']}
changes=[]
for s in second['testResults']:
 for c in s['assertionResults']:
  if c['status'] in ['pending','skipped','todo','disabled']:continue
  key=(s['name'],c['fullName']);assert key in latest and latest[key][1]['status']=='failed' and c['status']=='passed'
  changes.append({'file':str(Path(key[0]).relative_to(root)),'fullTitle':key[1],'first':'failed','latest':'passed'})
  latest[key]=(s,c,2)
assert len(changes)==3 and len(latest)==570 and all(c['status']=='passed' for s,c,n in latest.values())
cases=[{'file':str(Path(s['name']).relative_to(root)),'case':c['title'],'status':c['status']} for s,c,n in latest.values() if re.search(r'back|forward|cancel|close|draft|pending|complet|refresh|unmount|abort|late|discard|origin|locale|query|hash',c['title'],re.I)]
reports=['focused-attempt-1.json','focused-diagnostic-attempt-2.json']
commands=[{'command':a['command'],'exitCode':1},{'command':b['command'],'exitCode':0}]
data={'sourceCommit':source,'evidence':'Executed Vitest caller tests with actual mocks defined in each test. Original full567/570 failed run and separate exact3 diagnostic preserved; latest result by exact file/fullTitle only. No original failure cause established. Browser evidence separately appended.','commands':commands,'command':'See both exact commands above; VITEST_MAX_WORKERS=1, original deadlines.','tests':{'total':570,'passed':570,'failed':0,'reconciliation':'Latest executed result per exact file/fullTitle, preserving earlier567/570 and diagnostic3/3 with51unselected; not a single clean570run.'},'attempts':[{'file':str(out/name),'sha256':sha(out/name),'total':d['numTotalTests'],'passed':d['numPassedTests'],'failed':d['numFailedTests'],'unselected':d['numPendingTests']} for name,d in zip(reports,[first,second])],'callerCases':cases,'callerReconciliation':{'changes':changes,'receipt':str(out/'focused-current-source-reconciliation.json'),'sha256':sha(out/'focused-current-source-reconciliation.json'),'selectedOnly':True},'limits':['Admin browser persona only','Emulated camera and viewport do not establish physical hardware or worker field behavior','Unit test assertions are not a substitute for real browser runtime evidence','Original focused three failures remain unexplained. Diagnostic narrower passes do not establish their cause. Capacity fixture lacks NavigationGuardProvider and is not guard runtime proof.','Browser Back/Close/Cancel/completion verification is not yet established.']}
with (out/'runtime-qa.json').open('x') as f:json.dump(data,f,indent=2);f.write('\n')
with (out/'caller-runtime-preparation-receipt.json').open('x') as f:json.dump({'sourceCommit':source,'helperSha256':sha(__file__),'reportHashes':{n:sha(out/n) for n in reports},'runtimeSha256':sha(out/'runtime-qa.json'),'callerCases':len(cases),'latestAssertions':570,'sourceFiles':39,'sourceReadsOnlyNoAuth':True},f,indent=2);f.write('\n')
print('Prepared',len(cases),'exact caller entries; no browser/model/auth execution')
