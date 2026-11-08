"""Read-only current freeze checks; writes only one exclusive preflight receipt."""
from pathlib import Path
import ast
import datetime
import hashlib
import json
import subprocess
from audit_frozen_v2 import verify_frozen

out = Path(__file__).resolve().parent
root = Path.cwd()
sha = lambda p: hashlib.sha256(Path(p).read_bytes()).hexdigest()
read = lambda name: json.loads((out / name).read_text())
bindings = {}

def bind(path, expected=None):
    path = Path(path)
    actual = sha(path)
    if expected is not None:
        assert actual == expected, str(path)
    bindings[str(path)] = actual
    return actual

for name, expected in {
    'root-v5-wiring-disposition.json': '41863ce2b4b4fee8588e60ba5cba98d0e250714282a07bf20847890b7be9865a',
    'root-v5-prerequisite-review.json': '816efb3d482854d447d25da1fb02f9dea96d64a81227ba0f022a8097e05117bc',
    'runtime-independent-verification.json': 'cb8b02feb5ded722d8202c4ee6e943157055e64fa5bb4614a6d1dffeb396980f',
    'root-future-audit-disposition.json': 'f29a7e260f073da6e17a114c847da7e60ee020c3f443d8f2f340ab526ca34770',
    'root-barcode-reconciliation-preflight-disposition.json': '278721538e50347180bd6451c59eba09a8fc21082d77dbbbdfbccde3f220c1dc',
}.items():
    bind(out / name, expected)
for name in ['runtime-independent-verification.json', 'root-v5-prerequisite-review.json']:
    receipt = read(name)
    assert receipt['passed'] is True
    for item in receipt['bindings']:
        bind(item['path'], item['sha256'])
        if 'bytes' in item:
            assert Path(item['path']).stat().st_size == item['bytes']
disposition = read('root-v5-wiring-disposition.json')
for name, expected in disposition['approvedProductionWiring'].items():
    bind(out / name, expected)
bind(root / disposition['approvedKiroRunnerPath'], disposition['approvedKiroRunnerSha256'])
tests = read('observer-v5-tests-attempt-1.json')
assert tests['exitCode'] == 0
assert 'Ran 40 tests' in (out / 'observer-v5-tests-attempt-1.log').read_text()
for name, expected in tests['hashes'].items():
    bind(out / name, expected)
wiring = read('wiring-proof-attempt-1.json')
assert wiring['exitCode'] == 0 and wiring['actualObserverRun'] is True
assert 'Ran 6 tests' in (out / 'wiring-proof-attempt-1.log').read_text()
bind(out / 'wiring_proof.py', wiring['sourceSha256'])
bind(out / 'audit_observer_v5.py', wiring['observerSha256'])
for name in ['observer-v5-tests-attempt-1.json', 'observer-v5-tests-attempt-1.log',
             'wiring-proof-attempt-1.json', 'wiring-proof-attempt-1.log']:
    bind(out / name)
for change in read('audit-wiring-preparation.json')['changes']:
    bind(root / change['old'], change['oldSha256'])
    bind(root / change['new'], change['newSha256'])
    if change['diffSha256']:
        bind(out / (Path(change['new']).name + '.diff'), change['diffSha256'])
preparer = read('audit-input-wiring-preparation.json')
bind(root / preparer['baseline'], preparer['baselineSha256'])
bind(root / preparer['new'], preparer['newSha256'])
bind(out / 'prepare-audit-inputs.py.diff', preparer['diffSha256'])
successor = read('audit-input-v2-preparation.json')
bind(root / successor['baseline'], successor['baselineSha256'])
bind(root / successor['new'], successor['newSha256'])
bind(out / 'prepare-audit-inputs-v2.py.diff', successor['diffSha256'])
calls = [node for node in ast.walk(ast.parse((out / 'audit_observer_v5.py').read_text()))
         if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
         and node.func.attr == 'Popen']
assert len(calls) == 1 and calls[0].args[0].elts[2].value == '11'
binding = read('blind-input-binding.json')
assert disposition['approvedKiroRunnerPath'] in binding['runnerHashes']
assert 'scripts/ui-loop/stage2/audit-kiro.mjs' not in binding['runnerHashes']
assert '30 * 60_000' in (root / 'scripts/ui-loop/stage2/audit-sol.mjs').read_text()
assert '20 * 60 * 1000' in (out / 'frozen-inputs/audit-kiro.mjs').read_text()
assert read('kiro-availability-verification.json')['requestedModelAvailable'] is True
barcode = read('barcode-browser-verification.json')
assert barcode['stats']['unexpected'] == 0 and barcode['stats']['flaky'] == 0
assert barcode['stats']['skipped'] == 0 and not barcode['reportErrors']
assert barcode['allCasesPassed'] is True
assert read('barcode-browser-attempt-1-exit.json')['exitCode'] == 1
assert read('barcode-browser-attempt-2-exit.json')['exitCode'] == 0
for name, expected in barcode['bindings'].items():
    bind(root / name if name.startswith('tests/') else out / name, expected)
assert subprocess.check_output(['git', 'diff', '--name-only', 'HEAD'], text=True).splitlines() == ['tests/e2e/workspace/location-image-ai.spec.ts']
test_path = root / 'tests/e2e/workspace/location-image-ai.spec.ts'
bind(test_path, read('root-barcode-reconciliation-preflight-disposition.json')['formatter']['afterSha256'])
formatter = read('location-image-ai-formatter-adoption.json')
assert all(check['exitCode'] == 0 for check in formatter['checks'])
bind(out / 'location-image-ai-formatter-adoption.json')
for group in range(1, 7):
    assert (out / f'prompt-sol-g{group}.md').read_bytes() == (out / f'prompt-opus-g{group}.md').read_bytes()
    for model in ['sol', 'kiro']:
        for suffix in ['queue-v2.json', 'observer-v2.json', 'guard-v2.json']:
            assert not (out / f'{model}-g{group}-attempt-1-{suffix}').exists()
    for model in ['sol', 'opus']:
        assert not (out / f'raw-{model}-g{group}.json').exists()
equality = verify_frozen(root, out)
receipt = {
    'version': 5, 'verifiedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'frozenEquality': equality, 'bindings': bindings,
    'originalMockCases': 40, 'separateActualObserverRunFakeProcessCases': 6,
    'actualRunnerLoopArgumentVerifiedByAST': '11',
    'actualRunnerHashes': binding['runnerHashes'], 'sameCurrentPromptPerModel': True,
    'deadlinesMs': {'sol': 1800000, 'kiro': 1200000},
    'models': {'sol': 'gpt-6.1-sol', 'kiro': 'claude-opus-5.5 via requested Kiro CLI'},
    'effort': 'Requested high remains unchanged; unsupported warning does not establish effective high effort.',
    'kiroFormat': 'Only approved --output-format stream-json change; actual tool-output completeness remains untested.',
    'retryAdmission': 'Loop11 ordinary attempt1 groups1-6 per model only. No inherited or new retries.',
    'mockLimits': 'Native guard, model execution, full live process identity and protocol compliance are not established by mocks.',
    'authCalls': 0, 'backendCalls': 0, 'modelCalls': 0, 'realGuardProcessesStarted': 0,
    'packageAssignment': 'CLOSED; no completion evidence or fixture authorization.',
}
with (out / 'observer-v5-live-preflight.json').open('x') as stream:
    json.dump(receipt, stream, indent=2)
    stream.write('\n')
print(json.dumps({'allBytesEqual': equality['allBytesEqual'], 'originalMocks': 40,
                  'separateWiringCases': 6, 'receiptSha256': sha(out / 'observer-v5-live-preflight.json')}))
