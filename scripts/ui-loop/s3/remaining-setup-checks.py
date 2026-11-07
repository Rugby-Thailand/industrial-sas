#!/usr/bin/env python3
"""Offline revised wrapper checks; no live wrapper/auth/runtime invocation."""
import json, os, pathlib, subprocess, sys
assert os.environ.get('VITEST_MAX_WORKERS') == '1'
assert str(pathlib.Path.cwd()) in pathlib.Path('/tmp/industrial-sas-ui-heavy.owner').read_text()
# Historical01/02 tests assert then-false releases/absent roots. Preserve their bytes
# and receipts; new remaining tests bind selection, identity and full gate to this
# false boundary. All accepted auth/transport/SDK helper tests remain selected.
excluded={'setup-diagnostic-operation.test.mjs','setup-diagnostic02-operation.test.mjs','setup-diagnostic02-chain.test.mjs'}
helpers=sorted(str(p) for p in pathlib.Path('scripts/ui-loop/s3').glob('*.test.mjs') if '.browser.' not in p.name and p.name not in excluded)
changed=subprocess.check_output(['git','diff','--name-only'],text=True).splitlines()+subprocess.check_output(['git','ls-files','--others','--exclude-standard'],text=True).splitlines()
formatted=sorted(p for p in set(changed) if p.startswith(('scripts/ui-loop/s3/','docs/plans/ui-improvement-loop-2026-11-04/stages/s3/')) and pathlib.Path(p).suffix in {'.mjs','.json','.md'})
commands=[['node','--test','--test-concurrency=1',*helpers],['node','--test','--test-concurrency=1','scripts/ui-loop/s3/setup-boundary.browser.test.mjs','scripts/ui-loop/s3/auth-drain.browser.test.mjs'],['node','node_modules/eslint/bin/eslint.js','.','--max-warnings=0'],['node','node_modules/prettier/bin/prettier.cjs','--check',*formatted],['git','diff','--check']]
for command in commands:
 print(json.dumps({'command':command,'started':True}),flush=True)
 code=subprocess.call(command)
 print(json.dumps({'command':command,'exitCode':code}),flush=True)
 if code:sys.exit(code)
