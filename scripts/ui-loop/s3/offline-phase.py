#!/usr/bin/env python3
"""One auth-free phase, invoked inside the shared fair wrapper; never queues another."""
import hashlib, json, os, pathlib, subprocess, sys, time
root = pathlib.Path.cwd()
phase = sys.argv[1] if len(sys.argv) == 2 else None
commands = {
    'remaining-checks': ['python3', 'scripts/ui-loop/s3/remaining-setup-checks.py'],
    'remaining-chain': ['node', '--test', '--test-concurrency=1', 'scripts/ui-loop/s3/remaining-setup.test.mjs', 'scripts/ui-loop/s3/remaining-setup-chain.test.mjs', 'scripts/ui-loop/s3/remaining-setup-supervisor.test.mjs', 'scripts/ui-loop/s3/owned-sleep-guard.test.mjs'],
    'diagnostic02-checks': ['python3', 'scripts/ui-loop/s3/diagnostic02-checks.py'],
    'diagnostic02-chain': ['node', '--test', '--test-concurrency=1', 'scripts/ui-loop/s3/setup-diagnostic02-chain.test.mjs', 'scripts/ui-loop/s3/setup-diagnostic02-operation.test.mjs', 'scripts/ui-loop/s3/owned-sleep-guard.test.mjs'],
    'diagnostic-wrapper-node': ['node', '--test', '--test-concurrency=1', 'scripts/ui-loop/s3/setup-diagnostic-operation.test.mjs', 'scripts/ui-loop/s3/owned-sleep-guard.test.mjs'],
    'first-failure-node': ['node', '--test', '--test-concurrency=1', 'scripts/ui-loop/s3/setup-first-failure.test.mjs', 'scripts/ui-loop/s3/setup-final-proof.test.mjs', 'scripts/ui-loop/s3/auth-drain.test.mjs'],
    'fixture-checks': ['python3', 'scripts/ui-loop/s3/offline-checks.py', 'fixture'],
    'checks': ['python3', 'scripts/ui-loop/s3/offline-checks.py'],
    'node': ['node', '--test', '--test-concurrency=1', *sorted(str(p) for p in pathlib.Path('scripts/ui-loop/s3').glob('*.test.mjs') if '.browser.' not in p.name)],
    'callers-browser': ['node', '--test', '--test-concurrency=1', 'scripts/ui-loop/s3/guard-footer.browser.test.mjs'],
    'sdk-browser': ['node', '--test', '--test-concurrency=1', 'scripts/ui-loop/s3/sdk-capabilities.browser.test.mjs'],
    'adapters-browser': ['node', '--test', '--test-concurrency=1', 'scripts/ui-loop/s3/setup-boundary.browser.test.mjs', 'scripts/ui-loop/s3/auth-drain.browser.test.mjs'],
    'caller-unit': ['node', 'node_modules/vitest/vitest.mjs', 'run', '--maxWorkers=1', 'src/features/finishedGoods/FinishedGoodsTaskBack.test.tsx', 'src/features/finishedGoods/ProductScreens.test.tsx', 'src/components/ui/ForegroundOrdering.test.tsx'],
    'navigation': ['pnpm', 'check:navigation'],
    'lint': ['node', 'node_modules/eslint/bin/eslint.js', '.', '--max-warnings=0'],
}
assert phase in commands, 'Unknown offline phase'
assert os.environ.get('VITEST_MAX_WORKERS') == '1'
assert str(root) in pathlib.Path('/tmp/industrial-sas-ui-heavy.owner').read_text(), 'Fair slot is not owned by this worktree'
out = pathlib.Path('output/ui-loop/s3/offline-setup-boundary/phases') / f'{phase}-{time.time_ns() // 1000000}'
out.mkdir(parents=True, exist_ok=False)
sha = lambda data: hashlib.sha256(data).hexdigest()
source = json.loads(pathlib.Path('output/ui-loop/s3/loop-5/build-source.json').read_text())
assert source['sourceCommit'] == 'bcdabcf366ba52216fcc6dadf9048a4b260fbbe8'
assert source['buildId'] == 'Y25a37TZriCUpCaMx-gY0'
def application_unchanged():
    return all(sha(pathlib.Path(p).read_bytes()) == h for p, h in source['files'].items())
assert application_unchanged(), 'Pinned production source changed'
paths = sorted(p for p in pathlib.Path('scripts/ui-loop/s3').rglob('*') if p.is_file() and p.suffix in {'.mjs', '.tsx', '.ts', '.html', '.py'})
paths += [pathlib.Path('docs/plans/ui-improvement-loop-2026-11-04/stages/s3') / name for name in ['setup-fault-series-plan.json', 'setup-fault-boundary.json', 'guard-footer-operation-plan.json']]
inputs = {}
for path in paths:
    data = path.read_bytes(); inputs[str(path)] = sha(data)
    dest = out / 'inputs' / path; dest.parent.mkdir(parents=True, exist_ok=True); dest.write_bytes(data); dest.chmod(0o400)
    assert dest.stat().st_ino != path.stat().st_ino
receipt = {'phase': phase, 'command': commands[phase], 'parentCommit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip(), 'inputs': inputs, 'applicationSource': source['sourceCommit'], 'buildId': source['buildId'], 'fixtureSha256': sha(pathlib.Path('output/local-test-data.json').read_bytes()), 'authFree': True, 'productionSourceVerifiedBefore': True}
(out / 'inputs.json').write_text(json.dumps(receipt, indent=2) + '\n')
with (out / 'command.log').open('xb') as log:
    code = subprocess.call(commands[phase], stdout=log, stderr=subprocess.STDOUT)
receipt.update(exitCode=code, inputsUnchanged=all(sha(pathlib.Path(p).read_bytes()) == h for p, h in inputs.items()), productionSourceVerifiedAfter=application_unchanged(), logSha256=sha((out / 'command.log').read_bytes()))
receipt['passed'] = code == 0 and receipt['inputsUnchanged'] and receipt['productionSourceVerifiedAfter']
path = out / 'receipt.json'; path.write_text(json.dumps(receipt, indent=2) + '\n')
print(json.dumps({'phase': phase, 'exitCode': code, 'passed': receipt['passed'], 'inputsUnchanged': receipt['inputsUnchanged'], 'receipt': str(path), 'sha256': sha(path.read_bytes())}))
sys.exit(0 if receipt['passed'] else code or 1)
