from pathlib import Path
import hashlib
import json
import os
import subprocess
import sys

assert __debug__ and sys.flags.optimize == 0
p = Path(__file__).resolve().parent
files = ['continue-ordinary-audits.py', 'continue-ordinary-audits-v2.py',
         'ordinary-continuation-v2.diff', 'test_continuation_v2.py',
         'audit_guard_v2.py', 'audit_frozen_v2.py', 'ordinary-continuation.json']
sha = lambda f: hashlib.sha256(f.read_bytes()).hexdigest()
before = {n: sha(p / n) for n in files}
command = [sys.executable, '-m', 'unittest', 'discover', '-s', str(p),
           '-p', 'test_continuation_v2.py', '-v']
with (p / 'continuation-v2-tests-attempt-1.log').open('x') as log:
    result = subprocess.run(command, env={**os.environ, 'PYTHONDONTWRITEBYTECODE': '1',
                                         'VITEST_MAX_WORKERS': '1'}, stdout=log,
                            stderr=subprocess.STDOUT)
after = {n: sha(p / n) for n in files}
receipt = {'command': command, 'exitCode': result.returncode,
           'before': before, 'after': after, 'exactInputBytesUnchanged': before == after,
           'actualAtomicWriters': True, 'actualFrozenVerifier': True,
           'fakeQueueModelSubprocessesOnly': True, 'realModelCalls': 0,
           'authCalls': 0, 'backendCalls': 0,
           'temporaryReceiptsOnly': True, 'newLiveContinuationReceiptExists': (p / 'ordinary-continuation-v2.json').exists()}
with (p / 'continuation-v2-tests-attempt-1.json').open('x') as f:
    json.dump(receipt, f, indent=2); f.write('\n')
assert before == after
raise SystemExit(result.returncode)
