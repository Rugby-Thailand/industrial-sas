"""Verify one current-source attempt; retain any failures without relabeling."""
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

report = read('barcode-browser-attempt-1.json')
execution = read('barcode-browser-attempt-1-exit.json')
assert execution['sourceCommit'] == source and execution['productionBuildId'] == build
assert execution['retries'] == 0 and execution['workers'] == 1 and execution['exitCode'] == 0
assert not report['errors'] and not report['stats']['skipped'] and not report['stats']['flaky']
cases = collect(report['suites'])
assert len(cases) == 44 and len({key(item) for item in cases}) == 44
assert all(c['status'] == 'expected' and c['attemptStatuses'] == ['passed'] for c in cases)
bindings = {name: sha(out / name) for name in ['barcode-browser-attempt-1.json', 'barcode-browser-attempt-1.log', 'barcode-browser-attempt-1-exit.json']}
for name in ['barcode.spec.ts', 'barcode-scanning.spec.ts', 'location-image-ai.spec.ts']:
    path = Path('tests/e2e/workspace') / name
    assert path.read_bytes() == subprocess.check_output(['git', 'show', f'{source}:{path}'])
    bindings[str(path)] = sha(path)
raw_log = (out / 'barcode-browser-attempt-1.log').read_text()
warnings = Counter(line.split('[console.warn]', 1)[1].strip() for line in raw_log.splitlines() if '[console.warn]' in line)
errors = [line for line in raw_log.splitlines() if '[console.error]' in line or '[pageerror]' in line.lower()]
assert not errors
result = {'sourceCommit':source, 'productionBuildId':build, 'productionSourceSha256':fingerprint.hexdigest(), 'sourceFiles':len(files),
'allCasesPassed':True, 'stats':report['stats'], 'statsMeaning':'Single current-source attempt1 with44 expected passes; no retries/reconciliation.',
'reportErrors':report['errors'], 'executions':[{'attempt':1,'exitCode':0,'stats':report['stats']}], 'cases':cases, 'bindings':bindings,
'logReview':{'consoleWarnCounts':dict(warnings),'consoleErrorOrPageerrorMarkers':errors,'nodeColorWarnings':raw_log.count("The 'NO_COLOR' env is ignored")},
'limits':['Credential-free Vite real components/decoder with synthetic adapters, not authenticated production-backend or physical hardware proof.',
'Multi-format unsuccessful decoder warnings retained; explicit console.error/pageerror scan is not a zero-console claim.',
'Current source remains bound to this run; no future-source pass inheritance.']}
with (out / 'barcode-browser-verification.json').open('x') as stream:
    json.dump(result, stream, indent=2);stream.write('\n')
print(json.dumps({'allCasesPassed':True,'cases':len(cases),'receiptSha256':sha(out / 'barcode-browser-verification.json')}))
