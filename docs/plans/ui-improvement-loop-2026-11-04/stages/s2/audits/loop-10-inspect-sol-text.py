"""Read-only log comparison facts, not an automatic protocol/gate decision."""
from pathlib import Path
import hashlib
import json
import re
import sys

p = Path(__file__).resolve().parent
group = int(sys.argv[1])
assert 1 <= group <= 6
log_path = p / f'codex-sol-g{group}.log'
log = log_path.read_text()
lines = log.splitlines()
commands = [lines[i + 1] for i, line in enumerate(lines[:-1]) if line == 'exec']
required = re.findall(r'^\| `([^`]+)` \|', (p / f'mandatory-inputs-g{group}.md').read_text(), re.M)
results = []
for name in required:
    file = Path(name)
    if file.suffix == '.png':
        continue
    text = file.read_text()
    source_lines = text.splitlines(keepends=True)
    covered = set()
    ranges = []
    relative = str(file.relative_to(Path.cwd()))
    pattern = r"sed -n '(\d+),(\d+)p' " + re.escape(relative)
    for command in commands:
        for match in re.finditer(pattern, command):
            a, b = map(int, match.groups())
            original = ''.join(source_lines[a - 1:b])
            stripped = ''.join(line.lstrip(' ') for line in source_lines[a - 1:b])
            form = 'original' if original and original in log else (
                'leading indentation removed' if '| sed' in command and stripped and stripped in log else None)
            if form:
                covered.update(range(a, min(b, len(source_lines)) + 1))
            ranges.append({'start': a, 'end': b, 'matchedForm': form})
    contiguous = text.rstrip() in log
    results.append({'path': name, 'lines': len(source_lines),
                    'wholeTextContiguousInLog': contiguous,
                    'exactSourceLinesCoveredByLoggedRanges': len(covered),
                    'fullTextPresent': contiguous or len(covered) == len(source_lines),
                    'ranges': ranges})
report = {'group': group, 'logSha256': hashlib.sha256(log_path.read_bytes()).hexdigest(),
          'textInputs': results, 'allTextPresentInLog': all(r['fullTextPresent'] for r in results),
          'commands': commands, 'notAProtocolDecision': True,
          'limits': ['Text presence does not establish every internally exposed read.',
                     'Image inspection, scope, writes and attestation require separate assessment.']}
target = p / f'sol-g{group}-text-output-comparison.json'
with target.open('x') as f:
    json.dump(report, f, indent=2); f.write('\n')
print(json.dumps({'group': group, 'allTextPresentInLog': report['allTextPresentInLog'],
                  'unmatched': [r['path'] for r in results if not r['fullTextPresent']],
                  'commands': len(commands)}, indent=2))
