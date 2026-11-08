"""Inspect completed audit output only; never decide scores or semantic eligibility."""
from pathlib import Path
import argparse
import base64
import hashlib
import json
import re
import shlex

parser = argparse.ArgumentParser()
parser.add_argument('model', choices=['sol', 'kiro'])
parser.add_argument('group', type=int, choices=range(1, 7))
args = parser.parse_args()
out = Path(__file__).resolve().parent
root = Path.cwd()
sha = lambda p: hashlib.sha256(Path(p).read_bytes()).hexdigest()
label = 'sol' if args.model == 'sol' else 'opus'
log_path = out / (f'codex-sol-g{args.group}.log' if args.model == 'sol' else f'kiro-opus-g{args.group}.log')
raw_path = out / f'raw-{label}-g{args.group}.json'
observer = json.loads((out / f'{args.model}-g{args.group}-attempt-1-observer-v2.json').read_text())
assert observer['closedAt'] and observer['runnerExitCode'] == 0
assert observer['guardCleanupPassed'] and not observer.get('validationFailure')
assert observer['runnerIdentityAfter'] is None and observer['childIdentityAfter'] is None
log = log_path.read_text()
raw = json.loads(raw_path.read_text())
required = re.findall(r'^\| `([^`]+)` \| `([0-9a-f]{64})` \|', (out / f'mandatory-inputs-g{args.group}.md').read_text(), re.M)
assert required
for name, expected in required:
    assert sha(name) == expected, name

def missing_ranges(total, covered):
    ranges = []
    for number in range(1, total + 1):
        if number in covered:
            continue
        if ranges and number == ranges[-1][1] + 1:
            ranges[-1][1] = number
        else:
            ranges.append([number, number])
    return ranges

base = {'group': args.group, 'model': args.model, 'rawSha256': sha(raw_path),
        'logSha256': sha(log_path), 'mandatoryInputCount': len(required),
        'allExactPathsInAttestation': all(name in raw['notes'] for name, _ in required),
        'helperSha256': sha(__file__), 'semanticEligibilityDecided': False}
if args.model == 'sol':
    blocks = []
    for chunk in re.split(r'^exec\n', log, flags=re.M)[1:]:
        marker = ' in ' + str(root) + '\n'
        if marker not in chunk:
            continue
        command, body = chunk.split(marker, 1)
        body = re.split(r'^thinking\n|^codex\n|^viewed image', body, flags=re.M)[0]
        blocks.append((command, body))
    checks = []
    for name, _ in required:
        path = Path(name)
        if path.suffix == '.png':
            continue
        text = path.read_text()
        lines, covered, ranges, full = text.splitlines(True), set(), [], False
        for number, (command, body) in enumerate(blocks):
            if name not in command and str(path.relative_to(root)) not in command:
                continue
            if text.rstrip() in body:
                full = True
                covered.update(range(1, len(lines) + 1))
            try:
                script = shlex.split(command)[2]
            except (ValueError, IndexError):
                continue
            for first, last, file in re.findall(r'''sed -n ['"](\d+),(\d+)p['"] ([^\s;]+)''', script):
                if Path(shlex.split(file)[0]).resolve() != path:
                    continue
                first, last = int(first), min(int(last), len(lines))
                expected = ''.join(lines[first - 1:last]).rstrip()
                matched = bool(expected) and expected in body
                ranges.append({'from': first, 'to': last, 'execBlock': number,
                               'exactFullChunkInLoggedOutput': matched})
                if matched:
                    covered.update(range(first, last + 1))
        checks.append({'path': name, 'lines': len(lines), 'exactFullDocumentInLoggedOutput': full,
                       'completeRangeCoverage': len(covered) == len(lines), 'coveredLines': len(covered),
                       'unestablishedLineRanges': missing_ranges(len(lines), covered), 'ranges': ranges})
    result = {**base, 'textOutputChecks': checks, 'loggedExecCommands': [c for c, _ in blocks],
              'limits': ['Exact cat/sed output matching only; other methods require separate manual review.',
                         'Logged availability plus semantic attestation are distinct. No image proof is inferred here.']}
    target = out / f'sol-g{args.group}-text-access-proof.json'
else:
    completed, non_json = [], []
    for number, line in enumerate(log.splitlines(), 1):
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            if line.strip():
                non_json.append({'line': number, 'text': line})
            continue
        update = event.get('data', {}).get('update', {})
        if update.get('sessionUpdate') == 'tool_call_update' and update.get('status') == 'completed':
            completed.append((number, update))
    checks, images, inputs = [], [], []
    for name, _ in required:
        path = Path(name)
        data = path.read_bytes()
        matching = [(n, u) for n, u in completed if u.get('title') == 'Read File'
                    and u.get('rawInput', {}).get('path') == name]
        if path.suffix == '.png':
            payloads = []
            for number, update in matching:
                for block in update.get('content', []):
                    image = block.get('content', {})
                    if image.get('type') == 'image':
                        received = base64.b64decode(image['data'], validate=True)
                        payloads.append({'streamLine': number, 'mimeType': image['mimeType'],
                                         'bytes': len(received), 'sha256': hashlib.sha256(received).hexdigest(),
                                         'exactOriginalBytes': received == data})
            images.append({'path': name, 'readCalls': len(matching), 'returnedImagePayloads': payloads})
            continue
        source, covered, reads = data.decode(), set(), []
        for number, update in matching:
            message = update.get('rawOutput', {}).get('message', '')
            content = re.search(r'<content>\n(.*?)\n</content>', message, re.S)
            inner = content.group(1) if content else ''
            clipped = re.search(r'\.\.\.\[truncated (\d+) chars\]\.\.\.', inner)
            record = {'streamLine': number, 'input': update['rawInput'], 'returnedMessageChars': len(message),
                      'returnedMessageSha256': hashlib.sha256(message.encode()).hexdigest(),
                      'contextTruncatedChars': int(clipped.group(1)) if clipped else 0,
                      'exactContiguousSourceMatch': False}
            needle = inner.rstrip('\n')
            if not clipped and needle and needle in source:
                first = source[:source.index(needle)].count('\n') + 1
                last = first + needle.count('\n')
                record.update(exactContiguousSourceMatch=True, fromLine=first, toLine=last)
                covered.update(range(first, last + 1))
            reads.append(record)
        total = len(source.splitlines())
        missing = missing_ranges(total, covered)
        checks.append({'path': name, 'lines': total, 'completeUntruncatedOutputCoverage': not missing,
                       'coveredUntruncatedLines': len(covered), 'unestablishedLineRanges': missing, 'reads': reads})
    for number, update in completed:
        if update.get('title') == 'Update Session Information':
            continue
        source_input = update.get('rawInput', {})
        inputs.append({'streamLine': number, 'title': update.get('title'),
                       'input': {k: v for k, v in source_input.items() if k not in ['content', 'text']},
                       'omittedWriteBody': any(k in source_input for k in ['content', 'text'])})
    result = {**base, 'textOutputChecks': checks, 'imagePayloadChecks': images,
              'completedToolInputs': inputs, 'nonJsonDiagnostics': non_json,
              'limits': ['Read File ACP payload matching only; other methods need separate manual review.',
                         'Unestablished ranges conservatively omit retained head/tail fragments of clipped responses.',
                         'Image payloads decoded in memory only. No derivatives or raw-log edits.',
                         'Output availability is not semantic attention. Session metadata is not classified as an intentional derivative.']}
    target = out / f'kiro-g{args.group}-stream-access-proof.json'
with target.open('x') as stream:
    json.dump(result, stream, indent=2)
    stream.write('\n')
print(json.dumps({'proof': str(target), 'sha256': sha(target),
                  'unestablishedTextInputs': [Path(x['path']).name for x in result['textOutputChecks']
                                             if not x.get('completeRangeCoverage', x.get('completeUntruncatedOutputCoverage'))]}))
