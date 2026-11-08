"""Assemble completed manual access assessments without changing raw findings."""
from pathlib import Path
import hashlib
import json
from audit_frozen_v2 import verify_frozen

out = Path(__file__).resolve().parent
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
frozen = verify_frozen(Path.cwd(), out)
groups = []
for group in range(1, 7):
    for model in ('sol', 'kiro'):
        path = out / f'{model}-g{group}-access-receipt.json'
        receipt = json.loads(path.read_text())
        observer = json.loads((out / f'{model}-g{group}-attempt-1-observer-v2.json').read_text())
        queue = json.loads((out / f'{model}-g{group}-attempt-1-queue-v2.json').read_text())
        assert observer['closedAt'] and observer['runnerExitCode'] == 0
        assert observer['guardCleanupPassed'] and not observer.get('validationFailure')
        assert observer['runnerIdentityAfter'] is None and observer['childIdentityAfter'] is None
        assert queue['closedAt'] and queue['exitCode'] == 0
        label = 'sol' if model == 'sol' else 'opus'
        assert sha(out / f'raw-{label}-g{group}.json') == receipt['rawSha256']
        log = out / (f'codex-sol-g{group}.log' if model == 'sol' else f'kiro-opus-g{group}.log')
        assert sha(log) == receipt['logSha256']
        assert isinstance(receipt['finalGateEligible'], bool)
        correction = out / f'{model}-g{group}-access-format-correction.json'
        corrections = []
        if correction.exists():
            detail = json.loads(correction.read_text())
            assert detail['receiptSha256'] == sha(path)
            corrections.append({'path': correction.name, 'sha256': sha(correction), 'detail': detail})
        groups.append({'model': model, 'group': group, 'receipt': path.name,
                       'receiptSha256': sha(path), 'rawSha256': receipt['rawSha256'],
                       'logSha256': receipt['logSha256'], 'processExitCode': 0,
                       'ownedCleanupPassed': True,
                       'groupProtocolEligible': receipt['finalGateEligible'],
                       'eligibilityMeaning': receipt['eligibilityMeaning'],
                       'corrections': corrections,
                       'imageEvidence': receipt['imageEvidence'],
                       'limits': receipt['limits']})
result = {'sourceCommit': frozen['sourceCommit'], 'frozenEquality': frozen,
          'groups': groups, 'allGroupsProtocolEligible': all(g['groupProtocolEligible'] for g in groups),
          'stageGate': False, 'packageAssignment': 'CLOSED/unexecuted',
          'method': 'Aggregate of completed manual raw/access assessments with hash and closure checks; not a fresh independent audit or semantic attention proof.',
          'limits': ['Scores and eligibility remain separate. Every raw finding is retained even for ineligible groups.',
                     'No retry, prompt feedback, provider fallback or deadline extension.',
                     'Admin/emulated/physical-device/remote-Clerk and historical cleanup limits remain.',
                     'Actual package pending/completion is required separately before final runtime gate.']}
with (out / 'protocol-assessment.json').open('x') as stream:
    json.dump(result, stream, indent=2)
    stream.write('\n')
print(json.dumps({'groups': len(groups), 'allGroupsProtocolEligible': result['allGroupsProtocolEligible'], 'stageGate': False}))
