"""Reconcile exact cases from two preserved runs; never relabel first failures."""
from pathlib import Path
from collections import Counter
import datetime
import hashlib
import json
import subprocess

out = Path(__file__).resolve().parent
sha = lambda p: hashlib.sha256(Path(p).read_bytes()).hexdigest()
read = lambda name: json.loads((out / name).read_text())
source = subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip()
ready = read('source-ready.json')
assert source == ready['sourceCommit']
scopes = ['src', 'messages', 'convex', 'package.json', 'pnpm-lock.yaml', 'next.config.ts']
files = subprocess.check_output(['git', 'ls-files', *scopes], text=True).splitlines()
fingerprint = hashlib.sha256()
for name in files:
    fingerprint.update((name + '\0' + sha(name) + '\n').encode())
assert fingerprint.hexdigest() == ready['sourceSha256']
assert not subprocess.check_output(['git', 'diff', '--name-only', 'HEAD', '--', *scopes], text=True).strip()
build = Path('.next-build/BUILD_ID').read_text().strip()

def collect(suites):
    found = []
    for suite in suites:
        for spec in suite.get('specs', []):
            for test in spec['tests']:
                found.append({'file': spec['file'], 'title': spec['title'],
                              'project': test['projectName'], 'status': test['status'],
                              'attemptStatuses': [item['status'] for item in test['results']]})
        found.extend(collect(suite.get('suites', [])))
    return found

def key(case):
    return case['file'], case['title'], case['project']

cases = {}
executions = []
bindings = {}
logs = []
for attempt in [1, 2]:
    report = read(f'barcode-browser-attempt-{attempt}.json')
    execution = read(f'barcode-browser-attempt-{attempt}-exit.json')
    assert execution['sourceCommit'] == source and execution['productionBuildId'] == build
    assert execution['retries'] == 0 and execution['workers'] == 1
    assert execution['exitCode'] == (1 if attempt == 1 else 0)
    assert not report['errors'] and not report['stats']['skipped'] and not report['stats']['flaky']
    items = collect(report['suites'])
    assert len({key(item) for item in items}) == len(items)
    assert len(items) == (44 if attempt == 1 else 16)
    if attempt == 2:
        assert all(item['file'] == 'location-image-ai.spec.ts' for item in items)
        assert {key(item) for item in items} == {item for item in cases if item[0] == 'location-image-ai.spec.ts'}
    for item in items:
        cases[key(item)] = {**item, 'executionAttempt': attempt}
    executions.append({'attempt': attempt, 'exitCode': execution['exitCode'], 'stats': report['stats']})
    for suffix in ['json', 'log', '-exit.json']:
        name = f'barcode-browser-attempt-{attempt}{suffix if suffix.startswith("-") else "." + suffix}'
        bindings[name] = sha(out / name)
    raw_log = (out / f'barcode-browser-attempt-{attempt}.log').read_text()
    warnings = Counter(line.split('[console.warn]', 1)[1].strip()
                       for line in raw_log.splitlines() if '[console.warn]' in line)
    errors = [line for line in raw_log.splitlines()
              if '[console.error]' in line or '[pageerror]' in line.lower()]
    assert not errors
    logs.append({'attempt': attempt, 'consoleWarnCounts': dict(warnings),
                 'consoleErrorOrPageerrorMarkers': errors,
                 'nodeColorWarnings': raw_log.count("The 'NO_COLOR' env is ignored")})
assert len(cases) == 44
assert all(item['status'] == 'expected' and item['attemptStatuses'] == ['passed'] for item in cases.values())
assert Counter(item['executionAttempt'] for item in cases.values()) == {1: 28, 2: 16}
for name in ['barcode.spec.ts', 'barcode-scanning.spec.ts']:
    path = Path('tests/e2e/workspace') / name
    committed = subprocess.check_output(['git', 'show', f'{source}:{path}'])
    assert path.read_bytes() == committed
    bindings[str(path)] = sha(path)
assert read('barcode-browser-attempt-2-exit.json')['testSha256'] == '87eeefb9f8967de347f1eabc6447e8fece0488ca41d04b7d9931fba10cac839e'
for name in ['barcode-attempt-1-archive.json', 'root-location-image-ai-test-correction-disposition.json',
             'location-image-ai-test-correction-adoption.json']:
    bindings[name] = sha(out / name)
result = {
    'verifiedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'sourceCommit': source, 'productionBuildId': build,
    'productionSourceSha256': fingerprint.hexdigest(), 'sourceFiles': len(files),
    'allCasesPassed': True,
    'stats': {'expected': 44, 'skipped': 0, 'unexpected': 0, 'flaky': 0},
    'statsMeaning': 'Latest exact-case reconciliation: 28 cases from attempt1 plus 16 affected-spec cases from attempt2. Not a single 44-pass execution.',
    'reportErrors': [], 'executions': executions, 'cases': list(cases.values()),
    'bindings': bindings, 'logReview': logs,
    'testBoundary': {'file': 'tests/e2e/workspace/location-image-ai.spec.ts',
                     'executedAttempt1Sha256': '5af15c3bfa8db049edeec87eef98df82e6c709ce3b6ca99dcf606577d071e62e',
                     'executedAttempt2Sha256': '87eeefb9f8967de347f1eabc6447e8fece0488ca41d04b7d9931fba10cac839e',
                     'outsideApplicationFingerprint': True},
    'limits': ['First attempt remains exit1 with38pass/6fail; all failed inputs/results and6PNGs archived before correction.',
               'Credential-free Vite real components/decoder with synthetic adapters; not authenticated production-backend or physical camera/keyboard evidence.',
               'Multi-format decoder unsuccessful-format warnings retained. No console.error/pageerror marker found by explicit scan; not a zero-console claim.',
               'Application source/build/runtime remain d173; the approved test-only working-tree correction is outside that fingerprint.'],
}
with (out / 'barcode-browser-verification.json').open('x') as stream:
    json.dump(result, stream, indent=2)
    stream.write('\n')
print(json.dumps({'allCasesPassed': True, 'reconciledCases': len(cases), 'executions': executions,
                  'sourceSha256': fingerprint.hexdigest(), 'receiptSha256': sha(out / 'barcode-browser-verification.json')}))
