"""One approved affected-spec run; no retries or live backend/auth adapter."""
from pathlib import Path
import datetime
import hashlib
import json
import os
import socket
import subprocess
import time

out = Path('output/ui-loop/s2/loop-11')
sha = lambda p: hashlib.sha256(Path(p).read_bytes()).hexdigest()
authorization = out / 'root-location-image-ai-test-correction-disposition.json'
assert sha(authorization) == '8c11b9c8857f414287ebee363182c547e29b41fb120254fa82925e364560f1b0'
scope = json.loads(authorization.read_text())
assert sha(scope['file']) == scope['afterSha256']
assert json.loads((out / 'barcode-browser-attempt-1-exit.json').read_text())['exitCode'] != 0
archive = json.loads((out / 'barcode-attempt-1-archive.json').read_text())
for record in archive['files']:
    assert sha(record['archive']) == record['sha256']
ports = [3190, 3199, 3219]
for port in ports:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', port))
env = dict(os.environ, VITEST_MAX_WORKERS='1', WORKSPACE_PORT='3190',
           BARCODE_PORT='3199', PLAYWRIGHT_JSON_OUTPUT_FILE=str(out.resolve() / 'barcode-browser-attempt-2.json'))
env.pop('CI', None)
env.pop('PLAYWRIGHT_DIAGNOSTIC_RETRIES', None)
command = ['pnpm', 'exec', 'playwright', 'test', '--config', 'playwright.workspace.config.ts',
           'tests/e2e/workspace/location-image-ai.spec.ts', '--workers=1', '--retries=0']
before = {
    'sourceCommit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip(),
    'productionBuildId': Path('.next-build/BUILD_ID').read_text().strip(),
    'testSha256': sha(scope['file']), 'authorizationSha256': sha(authorization),
    'startedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
}
(out / 'barcode-browser-attempt-2-before.json').open('x').write(json.dumps(before, indent=2) + '\n')
started = time.time()
with (out / 'barcode-browser-attempt-2.log').open('x') as log:
    result = subprocess.run(command, env=env, stdout=log, stderr=subprocess.STDOUT)
after = {
    **before, 'command': command, 'exitCode': result.returncode,
    'elapsedSeconds': round(time.time() - started, 2), 'retries': 0, 'workers': 1,
    'finishedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(),
    'testSha256After': sha(scope['file']), 'portsVerifiedFreeBefore': ports,
    'harness': 'Credential-free Vite real components/decoder; synthetic adapter, not production-backend evidence.',
    'authCalls': 0, 'businessWrites': 0,
}
(out / 'barcode-browser-attempt-2-exit.json').open('x').write(json.dumps(after, indent=2) + '\n')
assert after['testSha256After'] == before['testSha256']
raise SystemExit(result.returncode)
