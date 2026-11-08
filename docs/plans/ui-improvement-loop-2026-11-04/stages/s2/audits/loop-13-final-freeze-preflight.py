"""Filesystem-only current freeze validation; no model/browser/auth launch."""
from pathlib import Path
import ast,datetime,hashlib,json,re,subprocess,shutil
from audit_frozen_v2 import verify_frozen
out=Path(__file__).resolve().parent;root=Path.cwd();bindings={}
sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
def bind(p,expected=None):
 p=Path(p);actual=sha(p)
 if expected is not None:assert actual==expected,str(p)
 bindings[str(p)]=actual
 return actual
read=lambda n:json.loads((out/n).read_text())
bind(out/'runtime-independent-verification.json','c438cf31efecec183b540e52a9e99ee7edfeaae361c2b941619079971211c49f')
independent=read('runtime-independent-verification.json');assert independent['passed']
for item in independent['bindings']:
 bind(item['path'],item['sha256'])
 if 'bytes' in item:assert Path(item['path']).stat().st_size==item['bytes']
assert independent['sourceCommit']==subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
assert independent['buildId']==Path('.next-build/BUILD_ID').read_text().strip()
bind(out/'execution-simplification-2026-11-08.md','fe89f70b95915a95d4770e1bc849499c9b589e3f7880af95534a3eedff85a0b5')
bind(out/'execution-simplification-2026-11-08.json','a6ba82f24d1c362e1c4d54ad24b80d1c759a9f1be4d7669b0c26758fd4830f3e')
bind(out/'prepare-audit-inputs.py','d1f102ecda1c4f5a4ad651b78f72595169c43a40dd4895d7e6590dbeed9db67f')
bind(out/'mandatory-header-after.md','b81f537862182f9647b76878831daf459050b087ac3c384d7f1185d286dbfa25')
bind(out/'access-output-proof.py','35642657ad15c2df10a7705513aba5aced0fb2872dd7830426d81953a99a6f40')
assert (out/'access-output-proof.py').read_bytes()==Path('output/ui-loop/s2/loop-11/access-output-proof.py').read_bytes()
for f in ['observer-v5-tests-attempt-1.json','observer-v5-tests-attempt-1.log','wiring-proof-attempt-1.json','wiring-proof-attempt-1.log','first-group-access-policy-binding.json','offline-prerequisite-verification.json']:
 bind(out/f)
mock=read('observer-v5-tests-attempt-1.json');assert mock['exitCode']==0
for name,h in mock['hashes'].items():bind(out/name,h)
assert 'Ran 40 tests' in (out/'observer-v5-tests-attempt-1.log').read_text()
wiring=read('wiring-proof-attempt-1.json');assert wiring['exitCode']==0 and wiring['sourceEqual']
for name,h in wiring['inputHashes'].items():bind(root/name,h)
assert 'Ran 6 tests' in (out/'wiring-proof-attempt-1.log').read_text()
bind(out/'wiring-proof-attempt-1.log',wiring['logSha256'])
calls=[n for n in ast.walk(ast.parse((out/'audit_observer_v5.py').read_text())) if isinstance(n,ast.Call) and isinstance(n.func,ast.Attribute) and n.func.attr=='Popen']
assert len(calls)==1 and calls[0].args[0].elts[2].value=='13'
blind=read('blind-input-binding.json')
kiro='output/ui-loop/s2/loop-13/frozen-inputs/audit-kiro.mjs'
assert kiro in blind['runnerHashes'] and 'scripts/ui-loop/stage2/audit-kiro.mjs' not in blind['runnerHashes']
bind(root/kiro,'790b9e061f27d213b3730758f4b44c1a4cd19ac6dde0c2267c93f5e708042850')
assert '30 * 60_000' in Path('scripts/ui-loop/stage2/audit-sol.mjs').read_text()
assert '20 * 60 * 1000' in (root/kiro).read_text()
barcode=read('barcode-browser-verification.json');assert barcode['allCasesPassed'] and len(barcode['cases'])==44
for p,h in barcode['bindings'].items():bind(root/p,h)
assert len(barcode['executions'])==1 and barcode['executions'][0]['exitCode']==0
capture=read('capture-current-source-verification.json');assert capture['captures']==70 and capture['issues']==0
bind(out/'barcode-browser-verification.json');bind(out/'capture-current-source-verification.json')
assert subprocess.check_output(['git','diff','--name-only','HEAD'],text=True).splitlines()==['scripts/ui-loop/stage2/inline-help-runtime.mjs']
bind('scripts/ui-loop/stage2/inline-help-runtime.mjs','d64b5891fc75fbe09b8c339be2b089e76f6383d7e79cdb214da46b8b1e255cd5')
header=(out/'mandatory-header-after.md').read_text();groups=[];screenIds=[];canonical=set()
for group in range(1,7):
 sol=out/f'prompt-sol-g{group}.md';opus=out/f'prompt-opus-g{group}.md';manifest=out/f'mandatory-inputs-g{group}.md'
 assert sol.read_bytes()==opus.read_bytes()
 text=manifest.read_text();assert text.startswith(header)
 required=re.findall(r'^\| `([^`]+)` \| `([0-9a-f]{64})` \|',text,re.M);assert required and len(required)==len(set(p for p,h in required))
 for p,h in required:bind(p,h)
 for name in ['PRODUCT.md','design-system.md','rubric.md','decisions.md','ui-competitive-benchmark-2026-11-04.md','audit.schema.json','runtime-qa-compact.json','runtime-independent-verification.json','runtime-inline-reconciliation.json','barcode-browser-attempt-1-exit.json']:
  assert any(Path(p).name==name for p,h in required),name
 assert next(Path(p).stat().st_size for p,h in required if Path(p).name=='runtime-qa-compact.json')==486118
 images=re.findall(r'^\d+\. (.+\.png)$',sol.read_text(),re.M);canonical.update(images)
 assert all(p in dict(required) for p in images)
 ids=re.findall(r'^### Screen `([^`]+)`',sol.read_text(),re.M);screenIds.extend(ids)
 for model in ['sol','kiro']:
  for suffix in ['queue-v2.json','observer-v2.json','keep-awake-v2.json','guard-v2.json']:
   assert not (out/f'{model}-g{group}-attempt-1-{suffix}').exists()
 for model in ['sol','opus']:assert not (out/f'raw-{model}-g{group}.json').exists()
 assert not (out/f'codex-sol-g{group}.log').exists() and not (out/f'kiro-opus-g{group}.log').exists()
 groups.append({'group':group,'screens':ids,'requiredEntries':len(required),'requiredPngs':sum(Path(p).suffix=='.png' for p,h in required),'solPromptSha256':bind(sol),'opusPromptSha256':bind(opus),'manifestSha256':bind(manifest),'allCurrentBytesMatch':True})
expected=[s['id'] for s in json.loads(Path('docs/plans/ui-improvement-loop-2026-11-04/stages/s2/screens.json').read_text())['screens']]
assert len(screenIds)==len(set(screenIds))==len(expected)==26 and set(screenIds)==set(expected)
assert len(canonical)==70
frozen=verify_frozen(root,out)
for name in ['provenance.json','blind-input-binding.json','final-freeze-preflight.py']:bind(out/name)
receipt={'verifiedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sourceCommit':independent['sourceCommit'],'productionSourceSha256':frozen['sourceSha256'],'buildId':independent['buildId'],'frozenEquality':frozen,'bindings':bindings,'groups':groups,'fullCompanionBytes':486118,'canonicalCaptures':70,'screens':26,'originalMocks':40,'separateActualObserverRunFakeProcessCases':6,'observerLoopArgument':'13','actualRunnerHashes':blind['runnerHashes'],'models':{'sol':'gpt-6.1-sol','kiro':'claude-opus-5.5 via requested Kiro CLI'},'deadlinesMs':{'sol':1800000,'kiro':1200000},'effort':'high requested unchanged; unsupported Kiro effort warning is not effective-high evidence.','modelAvailability':'Prior Loop11 CLI list-models confirmed Opus5.5 at2026-11-08T03:45Z; no fresh network/model query in this offline preflight. No fallback allowed.','modelExecutablePaths':{'codex':str(Path(shutil.which('codex')).resolve()),'kiro':str(Path('/Users/macbook/.local/bin/kiro-cli').resolve())},'firstGroupRule':'Inspect actual mandatory text/image payload evidence after each auditor first ordinary group; unrecovered gap pauses later same-auditor launches. No extra pilot/retry or reading relaxation.','modelAuthorization':False,'modelCalls':0,'authCalls':0,'backendCalls':0,'packageAssignment':'CLOSED','limits':independent['limitations']}
with (out/'final-freeze-preflight.json').open('x') as f:json.dump(receipt,f,indent=2);f.write('\n')
print(json.dumps({'allBytesEqual':frozen['allBytesEqual'],'counts':frozen['counts'],'groups':len(groups),'boundFiles':len(bindings),'sha256':sha(out/'final-freeze-preflight.json'),'modelsLaunched':0}))
