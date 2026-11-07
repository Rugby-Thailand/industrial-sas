from pathlib import Path
import subprocess,json,hashlib,datetime
p=Path('output/ui-loop/s2/loop-6');source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip();assert source=='3dd17b1a655c330ebea6de1722393160e8664367'
b=json.loads((p/'blind-input-binding.json').read_text());assert hashlib.sha256(Path('scripts/ui-loop/audit.mjs').read_bytes()).hexdigest()==b['runnerHashes']['scripts/ui-loop/audit.mjs']
assert not (p/'audit-sol.json').exists() and not (p/'audit-opus.json').exists(),'Preserve existing scored reports'
verification=["python3",str(p/"verify-final-freeze.py")]
subprocess.run(verification,check=True)
commands=[verification]
for model in ['sol','opus']:
 command=['node','scripts/ui-loop/stage2/validate-audit.mjs','6',model];subprocess.run(command,check=True);commands.append(command)
 command=['node','scripts/ui-loop/audit.mjs','--stage','2','--loop','6','--auditor',model]
 for g in range(1,7):command+=['--score',str(p/f'raw-{model}-g{g}.json')]
 subprocess.run(command,check=True);commands.append(command)
summary={}
for model in ['sol','opus']:
 d=json.loads((p/f'audit-{model}.json').read_text());summary[model]={'stageScore':d['stageScore'],'stageMedian':d['stageMedian'],'screens':len(d['screens']),'atLeastNine':sum(s['score']>=9 for s in d['screens']),'belowNine':[s['id'] for s in d['screens'] if s['score']<9]}
(p/'score-phase-receipt.json').write_text(json.dumps({'sourceCommit':source,'commands':commands,'exitCode':0,'completedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'results':summary,'gate':'NOT PASSED: Kirog1 mandatory runtime read incomplete; assess actual scores and remaining protocol; real package completion remains unexecuted'},indent=2)+'\n');print(json.dumps(summary,indent=2))
