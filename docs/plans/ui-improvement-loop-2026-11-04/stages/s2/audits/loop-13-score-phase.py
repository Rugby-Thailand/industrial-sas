"""Score only completed reports; missing groups and protocol gaps remain explicit."""
from pathlib import Path
import datetime
import hashlib
import json
import subprocess
from audit_frozen_v2 import verify_frozen

p = Path(__file__).resolve().parent
sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
before = verify_frozen(Path.cwd(), p)
completed = {'sol': [1, 2, 3], 'opus': [1]}
bindings = {}
for model, groups in completed.items():
    assert not (p / f'audit-{model}.json').exists()
    owner = 'kiro' if model == 'opus' else model
    for group in groups:
        receipt = json.loads((p / f'{owner}-g{group}-attempt-1-postcheck.json').read_text())
        assert receipt['runnerChildGuardClosurePassed'] and receipt['mandatoryHashesMatch']
        for name, expected in receipt['bindings'].items():
            assert sha(p / name) == expected, name
        raw = p / f'raw-{model}-g{group}.json'
        bindings[raw.name] = sha(raw)
commands = []
for model, groups in completed.items():
    command = ['node', 'scripts/ui-loop/audit.mjs', '--stage', '2', '--loop', '13', '--auditor', model]
    for group in groups:
        command += ['--score', str(p / f'raw-{model}-g{group}.json')]
    subprocess.run(command, check=True)
    commands.append(command)
results = {}
for model in completed:
    report = json.loads((p / f'audit-{model}.json').read_text())
    results[model] = {'scoredScreens': len(report['screens']), 'missing': report['missing'],
                      'returnedMin': report['stageScore'], 'returnedMedian': report['stageMedian'],
                      'atLeastNine': sum(s['score'] >= 9 for s in report['screens']),
                      'belowNine': [s['id'] for s in report['screens'] if s['score'] < 9],
                      'scoredSha256': sha(p / f'audit-{model}.json')}
for name, expected in bindings.items():
    assert sha(p / name) == expected
after = verify_frozen(Path.cwd(), p)
with (p / 'score-phase-receipt.json').open('x') as stream:
    json.dump({'at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
               'sourceCommit': before['sourceCommit'], 'frozenBefore': before, 'frozenAfter': after,
               'commands': commands, 'exitCode': 0, 'rawBindings': bindings, 'results': results,
               'scope': 'Partial campaign only. Sol4–6 and Kiro2–6 paused for explicit mandatory-text omissions in their predecessor. No invented reports or inherited scores.',
               'gatePassed': False, 'limits': 'Scorer stageScore/min is only the returned subset. Sol3 and Kiro1 are protocol-ineligible; real package assignment remains CLOSED/unexecuted.'}, stream, indent=2)
    stream.write('\n')
print(json.dumps(results, indent=2))
