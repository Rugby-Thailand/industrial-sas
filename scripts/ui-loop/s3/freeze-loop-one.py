"""Preserve loop1 before released app boundary; shared heavy slot, no backend calls."""
import hashlib
import io
import json
import shutil
import subprocess
import tarfile
from pathlib import Path
from datetime import datetime, timezone
root = Path.cwd()
loop = root / 'output/ui-loop/s3/loop-1'
target = root / 'output/ui-loop/s3/frozen-loop-1-585262da'
assert not target.exists(), 'Never overwrite frozen evidence'
source = '585262daa9bf314b2baf1e3a135c87afd05f2367'
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
record = json.loads((loop / 'build-source.json').read_text())
assert record['sourceCommit'] == source
assert record['buildId'] == 'Sj8B06ynG0pYehEEg2v5z'
for name, digest in record['files'].items():
    assert sha(root / name) == digest, 'Captured source changed'
source_build = root / record['distDir']
assert not any(p.is_symlink() for p in source_build.rglob('*'))
before = {str(p.relative_to(source_build)): sha(p) for p in sorted(source_build.rglob('*')) if p.is_file()}
target.mkdir(mode=0o700)
shutil.copytree(source_build, target / 'app-build', copy_function=shutil.copy2)
after = {str(p.relative_to(target / 'app-build')): sha(p) for p in sorted((target / 'app-build').rglob('*')) if p.is_file()}
assert before == after
assert before == {str(p.relative_to(source_build)): sha(p) for p in sorted(source_build.rglob('*')) if p.is_file()}
assert all((source_build / p).stat().st_ino != (target / 'app-build' / p).stat().st_ino for p in before)
paths = ['src', 'messages', 'convex', 'public', 'next.config.ts', 'package.json', 'pnpm-lock.yaml', 'tsconfig.json']
archive = subprocess.check_output(['git', 'archive', source, *paths])
(target / 'source').mkdir()
with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
    tar.extractall(target / 'source', filter='data')
for name, digest in record['files'].items():
    assert sha(target / 'source' / name) == digest
shutil.copytree(loop, target / 'evidence', ignore=shutil.ignore_patterns('app-build'), copy_function=shutil.copy2)
# Freeze the exact helpers used for the six-shot attempt separately from app source.
shutil.copytree(root / 'scripts/ui-loop/s3', target / 'helpers', copy_function=shutil.copy2)
inputs = ['PRODUCT.md', 'docs/plans/design-system.md', 'docs/contracts/back-navigation.md', 'docs/contracts/back-navigation.json']
inputs += [str(p.relative_to(root)) for p in (root / 'docs/plans/ui-improvement-loop-2026-11-04').glob('*.md')]
for name in inputs:
    to = target / 'inputs' / name
    to.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(root / name, to)
files = {str(p.relative_to(target)): sha(p) for p in sorted(target.rglob('*')) if p.is_file()}
receipt = {'sourceCommit': source, 'boundaryHead': subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip(), 'frozenAt': datetime.now(timezone.utc).isoformat(), 'preservedRoot': str(target), 'buildId': record['buildId'], 'files': files, 'productionFilesVerified': len(record['files']), 'buildFilesVerified': len(before), 'independentCopy': True, 'noHardlinks': True, 'originalBuildUntouched': True, 'readOnlyPermissions': True, 'authCalls': 0, 'backendCalls': 0, 'fixtureWindow': 'CLOSED'}
(target / 'identity.json').write_text(json.dumps(receipt, indent=2) + '\n')
for p in target.rglob('*'):
    p.chmod(0o555 if p.is_dir() else 0o444)
target.chmod(0o555)
(loop / 'frozen-boundary-585.json').write_text(json.dumps({'identitySha256': sha(target / 'identity.json'), **receipt}, indent=2) + '\n')
print(json.dumps({k:v for k,v in receipt.items() if k != 'files'}))
