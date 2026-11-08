"""Offline packaging/size proof only. Never invokes a model or existing runner."""
from pathlib import Path
import hashlib
import io
import json
import os
import re
import subprocess
import sys

out = Path(__file__).resolve().parent
frozen = out.parent / 'loop-13'
sha = lambda data: hashlib.sha256(data).hexdigest()

def exclusive(name, data):
    with (out / name).open('xb') as stream:
        stream.write(data)

def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode()

def rows(group):
    manifest = frozen / f'mandatory-inputs-g{group}.md'
    return [(Path(path), digest) for path, digest in re.findall(
        r'^\| `([^`]+)` \| `([0-9a-f]{64})` \|', manifest.read_text(), re.M)
        if Path(path).suffix != '.png']

ordered = rows(1)
assert len(ordered) == 14
assert all(rows(group) == ordered for group in range(2, 7))
parts = [b'STAGE2_COMPLETE_TEXT_V1\n']
records = []
for index, (path, expected) in enumerate(ordered, 1):
    data = path.read_bytes()
    assert sha(data) == expected, path
    data.decode('utf-8', errors='strict')
    assert b'\0' not in data
    metadata = {'index': index, 'path': str(path), 'bytes': len(data), 'sha256': expected}
    parts.extend([(json.dumps(metadata, ensure_ascii=False, separators=(',', ':')) + '\n').encode(),
                  data, b'\nEND_RECORD\n'])
    records.append(metadata)
parts.append(b'END_COMPLETE_TEXT\n')
package = b''.join(parts)

def unpack(blob):
    stream = io.BytesIO(blob)
    assert stream.readline() == b'STAGE2_COMPLETE_TEXT_V1\n'
    recovered = []
    for expected in records:
        metadata = json.loads(stream.readline())
        assert metadata == expected
        body = stream.read(metadata['bytes'])
        assert len(body) == metadata['bytes'] and sha(body) == metadata['sha256']
        assert stream.read(len(b'\nEND_RECORD\n')) == b'\nEND_RECORD\n'
        recovered.append(body)
    assert stream.read() == b'END_COMPLETE_TEXT\n'
    return recovered

recovered = unpack(package)
assert all(data == path.read_bytes() for data, (path, _) in zip(recovered, ordered))
exclusive('complete-text.txt', package)

# This is only a size specimen: the old prompt remains immutable and is not an
# approved future prompt. The same specimen is sent to both harmless fake ports.
prompts = [frozen / f'prompt-sol-g{group}.md' for group in range(1, 7)]
largest = max(prompts, key=lambda path: path.stat().st_size)
packet = largest.read_bytes() + b'\n\nOFFLINE_TRANSPORT_SIZE_SPECIMEN\n' + package
exclusive('transport-size-specimen.txt', packet)

child = (
    'import sys,hashlib,json;'
    'data=sys.stdin.buffer.read() if sys.argv[1]=="stdin" else sys.argv[2].encode("utf-8");'
    'print(json.dumps({"bytes":len(data),"sha256":hashlib.sha256(data).hexdigest()}))'
)
environment = {'LANG': 'C', 'LC_ALL': 'C', 'PYTHONUTF8': '1', 'PYTHONDONTWRITEBYTECODE': '1'}
cases = []
for name, mode, data in [('small-argv-control', 'argv', b'Z' * 4096),
                         ('complete-packet-stdin', 'stdin', packet),
                         ('complete-packet-argv', 'argv', packet)]:
    command = [sys.executable, '-c', child, mode]
    if mode == 'argv':
        command.append(data.decode('utf-8'))
    receipt = {'name': name, 'transport': mode, 'payloadBytes': len(data),
               'payloadSha256': sha(data), 'fakeExecutable': sys.executable,
               'argvStringBytesIncludingNul': sum(len(arg.encode()) + 1 for arg in command),
               'credentialFreeEnvironment': environment,
               'modelCliInvoked': False, 'timeoutSeconds': 10}
    try:
        result = subprocess.run(command, input=data if mode == 'stdin' else b'',
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                env=environment, timeout=10)
        receipt.update(exitCode=result.returncode,
                       stdout=result.stdout.decode('utf-8'), stderr=result.stderr.decode('utf-8'))
        assert result.returncode == 0 and not result.stderr
        received = json.loads(result.stdout)
        assert received == {'bytes': len(data), 'sha256': sha(data)}
        receipt['byteExactReceipt'] = True
    except OSError as error:
        receipt.update(spawned=False, errno=error.errno, error=str(error), byteExactReceipt=False)
        # A measured native argv size rejection is an outcome, not a retry cue.
        import errno
        assert mode == 'argv' and error.errno == errno.E2BIG
    cases.append(receipt)

negative = []
for name, blob in [('truncated-tail', package[:-1]),
                   ('altered-header', package.replace(b'STAGE2_COMPLETE_TEXT_V1', b'STAGE2_COMPLETE_TEXT_V2', 1)),
                   ('extra-trailing-byte', package + b'X')]:
    try:
        unpack(blob)
    except (AssertionError, ValueError):
        negative.append({'case': name, 'rejected': True})
    else:
        raise AssertionError(name)
for path, digest in ordered:
    assert sha(path.read_bytes()) == digest
receipt = {'scope': 'Offline prospective transport specimen from preserved Loop13 bytes; not a future freeze or prompt release.',
           'documents': records, 'allSixGroupsSameTextPathsHashesOrder': True,
           'packageBytes': len(package), 'packageSha256': sha(package),
           'sourceBytesTotal': sum(record['bytes'] for record in records),
           'all14ReassembledByteExact': True, 'sourceFilesUnchanged': True,
           'largestOldPrompt': str(largest), 'largestOldPromptSha256': sha(largest.read_bytes()),
           'packetBytes': len(packet), 'packetSha256': sha(packet),
           'nativeSCARGMAX': os.sysconf('SC_ARG_MAX'),
           'fakeProcessCases': cases, 'packageRejectionChecks': negative,
           'originalRunnerOrPromptModified': False, 'modelsLaunched': 0,
           'limits': ['Fake Python transport proves only byte delivery at this size with the recorded small credential-free environment.',
                      'No proof of Kiro stdin support, provider/context capacity, semantic full reading or tool-output completeness.',
                      'No future source bytes, prompt, runner, options, model, deadline or campaign approved by this specimen.'],
           'readyForModelRelease': False}
exclusive('offline-verification.json', json_bytes(receipt))
print(json.dumps({'documents': len(records), 'packageBytes': len(package), 'packetBytes': len(packet),
                  'nativeSCARGMAX': receipt['nativeSCARGMAX'],
                  'cases': [{k: case.get(k) for k in ['name', 'byteExactReceipt', 'errno']} for case in cases],
                  'modelsLaunched': 0}))
