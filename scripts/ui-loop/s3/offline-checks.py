#!/usr/bin/env python3
"""One bounded final offline validation phase; no auth, app build or live capture."""
import json, os, pathlib, subprocess, sys, time
assert os.environ.get('VITEST_MAX_WORKERS') == '1'
assert str(pathlib.Path.cwd()) in pathlib.Path('/tmp/industrial-sas-ui-heavy.owner').read_text()
helpers = sorted(str(p) for p in pathlib.Path('scripts/ui-loop/s3').glob('*.test.mjs') if '.browser.' not in p.name)
changed = subprocess.check_output(['git', 'diff', '--name-only'], text=True).splitlines()
changed += subprocess.check_output(['git', 'ls-files', '--others', '--exclude-standard'], text=True).splitlines()
formatted = sorted(p for p in set(changed) if p.startswith(('scripts/ui-loop/s3/', 'docs/plans/ui-improvement-loop-2026-11-04/stages/s3/')) and pathlib.Path(p).suffix in {'.mjs', '.tsx', '.ts', '.html', '.json', '.md'})
commands = [
    ['node', '--test', '--test-concurrency=1', *helpers],
    ['node', '--test', '--test-concurrency=1', 'scripts/ui-loop/s3/setup-boundary.browser.test.mjs', 'scripts/ui-loop/s3/auth-drain.browser.test.mjs'],
    ['node', 'node_modules/vitest/vitest.mjs', 'run', '--maxWorkers=1', 'src/features/finishedGoods/FinishedGoodsTaskBack.test.tsx', 'src/features/finishedGoods/ProductScreens.test.tsx', 'src/components/ui/ForegroundOrdering.test.tsx'],
    ['pnpm', 'check:navigation'],
    ['node', 'node_modules/eslint/bin/eslint.js', '.', '--max-warnings=0'],
    ['node', 'node_modules/prettier/bin/prettier.cjs', '--check', *formatted],
    ['git', 'diff', '--check'],
]
if sys.argv[1:] == ['fixture']:
    checker=pathlib.Path('.cache/bun-checker/bun-v1.4.3-bun-darwin-aarch64/bun').resolve()
    assert checker.is_file()
    os.environ['PATH']=str(checker.parent)+os.pathsep+os.environ['PATH']
    # Existing generated types only: no typegen/build/source/served-dist mutation.
    commands=[
        ['node', 'scripts/ci/install-bun-checker.mjs', '--verify'],
        [str(checker), '--check', '--no-pretty'],
        ['node', '--test', '--test-concurrency=1', 'scripts/ui-loop/s3/guard-footer.browser.test.mjs'],
        ['node', 'node_modules/eslint/bin/eslint.js', '.', '--max-warnings=0'],
        ['node', 'node_modules/prettier/bin/prettier.cjs', '--check', *formatted],
        ['git', 'diff', '--check'],
    ]
elif sys.argv[1:]:
    raise RuntimeError('Unplanned offline checks selection')
for command in commands:
    print(json.dumps({'command':command,'started':True}), flush=True)
    started=time.monotonic()
    code=subprocess.call(command)
    print(json.dumps({'command':command,'exitCode':code,'elapsedSeconds':round(time.monotonic()-started,3)}), flush=True)
    if code:sys.exit(code)
