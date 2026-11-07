from pathlib import Path
import json,hashlib,datetime
from audit_frozen_v2 import verify_frozen
out=Path(__file__).resolve().parent;root=Path.cwd();sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
prepared=json.loads((out/'observer-v3-preparation.json').read_text());tests=json.loads((out/'observer-v3-tests-attempt-1.json').read_text())
assert tests['exitCode']==0 and 'Ran 40 tests' in (out/'observer-v3-tests-attempt-1.log').read_text()
for name,r in prepared['changes'].items():
 assert sha(out/name)==r['afterSha256'] and sha(out/(name+'.diff'))==r['diffSha256']
 assert sha(out/'prior-observer-v2'/name.replace('_v3','_v2'))==r['beforeSha256']
for name in ['audit_guard_v2.py','audit_frozen_v2.py']:
 assert sha(out/name)==sha(out/'prior-observer-v2'/name)
for name,h in tests['hashes'].items():assert sha(out/name)==h
runners={}
for name in ['audit-sol.mjs','audit-kiro.mjs','audit-kiro-phase.py','audit.mjs','audit.schema.json']:
 p=root/('scripts/ui-loop/stage2/'+name if name.startswith(('audit-sol','audit-kiro')) else 'scripts/ui-loop/'+name)
 old=root/'output/ui-loop/s2/loop-7/frozen-inputs'/name
 assert sha(p)==sha(old);runners[str(p.relative_to(root))]=sha(p)
assert '30 * 60_000' in (root/'scripts/ui-loop/stage2/audit-sol.mjs').read_text()
assert '20 * 60 * 1000' in (root/'scripts/ui-loop/stage2/audit-kiro.mjs').read_text()
for i in range(1,7):assert (out/f'prompt-sol-g{i}.md').read_bytes()==(out/f'prompt-opus-g{i}.md').read_bytes()
equality=verify_frozen(root,out)
receipt={'version':3,'verifiedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'frozenEquality':equality,'helperChanges':prepared['changes'],'testReceiptSha256':sha(out/'observer-v3-tests-attempt-1.json'),'testsPassed':40,'testHashes':tests['hashes'],'coreGuardAndFrozenVerifierByteIdentical':True,'frozenCliRunnerHashesUnchangedFromLoop7':runners,'sameCurrentPromptPerModel':True,'deadlinesMs':{'sol':1800000,'kiro':1200000},'models':{'sol':'gpt-6.1-sol','kiro':'claude-opus-5.5 via requested Kiro CLI'},'effort':'Requested high option unchanged; do not claim effective high effort when Kiro warns unsupported.','retryAdmission':'Loop8 ordinary attempt1 only. No inherited or new retry authorization.','powerScope':'One automatic owned-child caffeinate -i -s -w guard only after normal acquired lock, runner/child PID/start/parent/cwd/resolved-executable verification before/after guard spawn; no queued/global power changes or audit-child signals.','authCalls':0,'backendCalls':0,'modelCalls':0,'realGuardProcessesStarted':0}
with (out/'observer-v3-live-preflight.json').open('x') as f:json.dump(receipt,f,indent=2);f.write('\n')
print(json.dumps({'allBytesEqual':equality['allBytesEqual'],'testsPassed':40,'receiptSha256':sha(out/'observer-v3-live-preflight.json')},indent=2))
