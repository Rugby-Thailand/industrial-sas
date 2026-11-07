from pathlib import Path
import sys,json,hashlib,subprocess
model,group=sys.argv[1:];p=Path('output/ui-loop/s2/loop-6');assert model in ['sol','opus'] and group in '123456'
rawfile=p/f'raw-{model}-g{group}.json';raw=json.loads(rawfile.read_text());log=p/f'{"codex-sol" if model=="sol" else "kiro-opus"}-g{group}.log'
r={'auditor':model,'group':int(group),'sourceCommit':json.loads((p/'source-ready.json').read_text())['sourceCommit'],'rawAttestation':raw['notes'],'optionalOriginal':'Read access disclosed in original notes; companion is not original','rawSha256':hashlib.sha256(rawfile.read_bytes()).hexdigest(),'logSha256':hashlib.sha256(log.read_bytes()).hexdigest(),'gateEligibility':'Not established by this receipt; retain per-input attestation, limitations and schema/process evidence separately','limits':'No inference of full access from hashes alone. Generic logs do not prove absence of other filesystem writes. Actual package completion and physical hardware remain unverified.'}
if model=='opus':
 life=json.loads((p/f'kiro-lifecycle-g{group}.json').read_text());assert life['exitCode']==0
 result=subprocess.run(['ps','-p',','.join(str(life[k]) for k in ['runnerPid','childPid']),'-o','pid=,lstart=,comm='],capture_output=True,text=True)
 r.update(childElapsedMs=life['childElapsedMs'],timeoutFired=life['timeoutFiredAt'],signal=life['signalRequested'],ownedPidsAfterExit=result.stdout.strip() or 'No matching owned runner/child PID',noProcessesSignalled=True,methodLimit='Pending manual per-input access review. Inspect actual notes and logs; do not infer full reads or lack of writes from generic events.',requestedModel='claude-opus-5.5',requestedEffort='high',effectiveEffort='Not established; no fallback')
else:r.update(runtimeReadCommandsObserved=[l for l in log.read_text().splitlines() if '/bin/zsh -lc' in l and 'runtime-qa-compact' in l],methodLimit='Pending manual per-input access review. CLI image attachments alone do not prove inspection; review actual notes and logs.')
(p/f'evidence-access-{model}-g{group}.json').write_text(json.dumps(r,indent=2)+'\n');print({k:v for k,v in r.items() if k in ['auditor','group','childElapsedMs','ownedPidsAfterExit']})
