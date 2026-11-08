from pathlib import Path
import subprocess,json,hashlib,datetime
p=Path('output/ui-loop/s2/loop-11');source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip();assert source==json.loads((p/'source-ready.json').read_text())['sourceCommit']
b=json.loads((p/'blind-input-binding.json').read_text());assert hashlib.sha256(Path('scripts/ui-loop/audit.mjs').read_bytes()).hexdigest()==b['runnerHashes']['scripts/ui-loop/audit.mjs']
assert not (p/'audit-sol.json').exists() and not (p/'audit-opus.json').exists(),'Preserve existing scored reports'
from audit_frozen_v2 import verify_frozen
frozen_equality=verify_frozen(Path.cwd(),p)
for model in ['sol','kiro']:
 for g in range(1,7):
  r=json.loads((p/f'{model}-g{g}-attempt-1-observer-v2.json').read_text())
  assert r['runnerExitCode']==0 and r['guardCleanupPassed'] and not r.get('validationFailure')
  assert r['runnerIdentityAfter'] is None and r['childIdentityAfter'] is None
commands=[]
for model in ['sol','opus']:
 command=['node','scripts/ui-loop/stage2/validate-audit.mjs','11',model];subprocess.run(command,check=True);commands.append(command)
 command=['node','scripts/ui-loop/audit.mjs','--stage','2','--loop','11','--auditor',model]
 for g in range(1,7):command+=['--score',str(p/f'raw-{model}-g{g}.json')]
 subprocess.run(command,check=True);commands.append(command)
summary={}
for model in ['sol','opus']:
 d=json.loads((p/f'audit-{model}.json').read_text());summary[model]={'stageScore':d['stageScore'],'stageMedian':d['stageMedian'],'screens':len(d['screens']),'atLeastNine':sum(s['score']>=9 for s in d['screens']),'belowNine':[s['id'] for s in d['screens'] if s['score']<9]}
(p/'score-phase-receipt.json').write_text(json.dumps({'sourceCommit':source,'frozenEquality':frozen_equality,'commands':commands,'exitCode':0,'completedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'results':summary,'gate':'NOT ESTABLISHED: scores alone do not establish mandatory-input compliance or real package completion; assess current protocol receipts and unresolved runtime requirements'},indent=2)+'\n');print(json.dumps(summary,indent=2))
