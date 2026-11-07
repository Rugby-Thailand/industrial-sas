from pathlib import Path
import json,subprocess,sys,datetime,hashlib
p=Path('output/ui-loop/s2/loop-7');n=int(sys.argv[1]);phase=json.loads((p/'annotation-plan.json').read_text())['batches'][n-1];receipt=p/f'annotation-batch-{n}-receipt.json';assert not receipt.exists(),'Preserve prior attempts'
start=datetime.datetime.now(datetime.timezone.utc).isoformat()
with (p/f'annotation-batch-{n}.log').open('w') as log:r=subprocess.run(phase['command'],stdout=log,stderr=subprocess.STDOUT)
receipt.write_text(json.dumps({'batch':n,'beforeLoop':phase['beforeLoop'],'frames':len(phase['names']),'command':phase['command'],'startedAt':start,'finishedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'exitCode':r.returncode,'applicationSource':'2be7caa436e6ca54fb982f6c48f505fae6d6624f','rendererCommit':'786ac6f30ca92f26b7a8f721a0bba20d4e11e6fe','rendererSha256':hashlib.sha256(Path('scripts/ui-loop/annotate.mjs').read_bytes()).hexdigest()},indent=2)+'\n');raise SystemExit(r.returncode)
