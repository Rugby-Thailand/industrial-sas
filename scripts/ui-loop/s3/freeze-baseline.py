"""One bounded, read-only-input preservation phase; run under shared heavy lock."""
import hashlib
import io
import json
from pathlib import Path
import shutil
import subprocess
import tarfile
from datetime import datetime, timezone

SOURCE = '435651050dedb02cde4a00505da8bc1dfe248d25'
root = Path.cwd()
loop = root / 'output/ui-loop/s3/loop-0'
bundle = Path('/tmp/industrial-ui-s3-baseline-43565105')
build_copy = root / 'output/ui-loop/s3/baseline-build-43565105'
assert not bundle.exists() and not build_copy.exists(), 'Never overwrite a preserved baseline'
sha = lambda data: hashlib.sha256(data).hexdigest()
file_sha = lambda p: sha(p.read_bytes())
build_source = json.loads((loop / 'build-source.json').read_text())
provenance = json.loads((root / 'docs/plans/ui-improvement-loop-2026-11-04/stages/s3/baseline-provenance.json').read_text())
for path, digest in build_source['files'].items():
    assert file_sha(root / path) == digest, f'Live captured source changed: {path}'
    assert sha(subprocess.check_output(['git', 'show', f'{SOURCE}:{path}'])) == digest, f'Commit mismatch: {path}'
for path, digest in provenance['frozenInputHashes'].items():
    assert file_sha(root / path) == digest, f'Binding input changed: {path}'
assert (root / '.next-loop/BUILD_ID').read_text().strip() == build_source['buildId']
# A git archive is evidence, with no .git metadata or executable checkout.
paths = ['src', 'messages', 'convex', 'public', 'next.config.ts', 'package.json', 'pnpm-lock.yaml', 'tsconfig.json']
bundle.mkdir()
archive = subprocess.check_output(['git', 'archive', SOURCE, *paths])
with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
    tar.extractall(bundle, filter='data')
inputs = [*provenance['frozenInputHashes'], 'docs/plans/ui-improvement-loop-2026-11-04/plan.md', 'docs/plans/ui-improvement-loop-2026-11-04/parallel-execution.md', 'docs/plans/ui-improvement-loop-2026-11-04/stages/s3/screens.json', 'scripts/ui-loop/audit.schema.json', 'scripts/ui-loop/audit.mjs']
evidence = [*loop.glob('*.png'), *loop.glob('*.aria.yml'), *loop.glob('prompt-*.md'), *[loop / p for p in ['runtime-qa.json', 'captures.json', 'console-review.json', 'build-source.json']]]
for source in [*[root / p for p in inputs], *evidence]:
    target = bundle / source.relative_to(root)
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, target)
# No prior audit scores, implementer notes, credentials or local fixture are copied.
files = {str(p.relative_to(bundle)): file_sha(p) for p in sorted(bundle.rglob('*')) if p.is_file()}
identity = {'sourceCommit': SOURCE, 'frozenAt': datetime.now(timezone.utc).isoformat(), 'buildId': build_source['buildId'], 'buildFingerprint': sha(json.dumps(build_source, separators=(',', ':'), ensure_ascii=False).encode()), 'files': files, 'capturedProductionFilesVerified': len(build_source['files']), 'shots': len(list(loop.glob('*.png'))), 'missingShots': 12}
(bundle / 'identity.json').write_text(json.dumps(identity, indent=2) + '\n')
# Python copy2 copies bytes, never links or clone aliases. Verify every inode/hash.
source_build = root / '.next-loop'
assert not any(p.is_symlink() for p in source_build.rglob('*')), 'Build symlink requires explicit handling'
before = {str(p.relative_to(source_build)): file_sha(p) for p in sorted(source_build.rglob('*')) if p.is_file()}
shutil.copytree(source_build, build_copy, copy_function=shutil.copy2)
after = {str(p.relative_to(build_copy)): file_sha(p) for p in sorted(build_copy.rglob('*')) if p.is_file()}
assert before == after, 'Build copy differs'
assert before == {str(p.relative_to(source_build)): file_sha(p) for p in sorted(source_build.rglob('*')) if p.is_file()}, 'Build changed during preservation'
assert all((source_build / p).stat().st_ino != (build_copy / p).stat().st_ino for p in before), 'Hardlink detected'
for directory in [bundle, build_copy]:
    for p in directory.rglob('*'):
        p.chmod(0o555 if p.is_dir() else 0o444)
    directory.chmod(0o555)
receipt = {'sourceCommit': SOURCE, 'boundaryHead': subprocess.check_output(['git', 'rev-parse', 'HEAD'], text=True).strip(), 'frozenAt': identity['frozenAt'], 'bundle': str(bundle), 'bundleIdentitySha256': file_sha(bundle / 'identity.json'), 'bundleFiles': len(files), 'productionFilesVerified': len(build_source['files']), 'buildId': build_source['buildId'], 'preservedBuild': str(build_copy), 'buildFiles': before, 'copyVerified': True, 'noHardlinks': True, 'noSymlinks': True, 'readOnlyPermissions': True, 'fixtureWindow': 'CLOSED', 'missingBaselineShots': 12, 'lastLiveAuditGroup': 9}
(loop / 'frozen-boundary.json').write_text(json.dumps(receipt, indent=2) + '\n')
print(json.dumps({k: v for k, v in receipt.items() if k != 'buildFiles'}))
print(f'Preserved {len(before)} independent build files')
