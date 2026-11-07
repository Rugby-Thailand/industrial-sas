#!/usr/bin/env python3
"""Offline revised wrapper checks; no live wrapper/auth/runtime invocation."""
import json, os, pathlib, subprocess, sys
assert os.environ.get('VITEST_MAX_WORKERS') == '1'
assert str(pathlib.Path.cwd()) in pathlib.Path('/tmp/industrial-sas-ui-heavy.owner').read_text()
# Diagnostic01's preserved test imports its now-released/stopped boundary and asserts
# its historical false/absent state. The identical24 cases are rebound to false02;
# the old test, its 334-pass receipt and stopped state remain immutable.
helpers=sorted(str(p) for p in pathlib.Path('scripts/ui-loop/s3').glob('*.test.mjs') if '.browser.' not in p.name and p.name != 'setup-diagnostic-operation.test.mjs')
changed=subprocess.check_output(['git','diff','--name-only'],text=True).splitlines()+subprocess.check_output(['git','ls-files','--others','--exclude-standard'],text=True).splitlines()
formatted=sorted(p for p in set(changed) if p.startswith(('scripts/ui-loop/s3/','docs/plans/ui-improvement-loop-2026-11-04/stages/s3/')) and pathlib.Path(p).suffix in {'.mjs','.json','.md'})
commands=[['node','--test','--test-concurrency=1',*helpers],['node','--test','--test-concurrency=1','scripts/ui-loop/s3/setup-boundary.browser.test.mjs','scripts/ui-loop/s3/auth-drain.browser.test.mjs'],['node','node_modules/eslint/bin/eslint.js','.','--max-warnings=0'],['node','node_modules/prettier/bin/prettier.cjs','--check',*formatted],['git','diff','--check']]
for command in commands:
 print(json.dumps({'command':command,'started':True}),flush=True)
 code=subprocess.call(command)
 print(json.dumps({'command':command,'exitCode':code}),flush=True)
 if code:sys.exit(code)
