"""Actual atomic writers and frozen verifier; only queue/model execution is fake."""
from pathlib import Path
import hashlib
import json
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import audit_guard_v2 as guard

HERE = Path(__file__).resolve().parent
OLD = (HERE / 'continue-ordinary-audits.py').read_text()
NEW = (HERE / 'continue-ordinary-audits-v2.py').read_text()


class ContinuationContract(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.addCleanup(self.temp.cleanup)
        self.calls = []
        self.ids = []
        self.failure = None
        self.fail_at = 1
        self.artifact = self.root / 'mandatory.txt'
        self.artifact.write_text('immutable input')
        (self.root / 'mandatory-current-bytes-preflight.json').write_text(json.dumps({
            'files': {str(self.artifact): hashlib.sha256(self.artifact.read_bytes()).hexdigest()}}))
        current = json.loads((HERE / 'provenance.json').read_text())
        (self.root / 'provenance.json').write_text(json.dumps({
            'sourceCommit': current['sourceCommit'],
            'productionSourceSha256': current['productionSourceSha256'],
            'artifacts': {'mandatory.txt': hashlib.sha256(self.artifact.read_bytes()).hexdigest()},
            'harnessSha256': {}}))
        (self.root / 'blind-input-binding.json').write_text(json.dumps({
            'sourceCommit': current['sourceCommit'], 'runnerHashes': {},
            'frozenInputs': {}, 'promptsAndManifests': {}}))
        for pair in [('sol', 1), ('kiro', 1), ('sol', 2)]:
            self.complete(*pair)
        self.writer = guard.update_owned_json
        self.actual_run = subprocess.run

    def complete(self, model, group):
        stem = f'{model}-g{group}-attempt-1'
        (self.root / f'{stem}-queue-v2.json').write_text(json.dumps({'closedAt': 'closed', 'exitCode': 0}))
        (self.root / f'{stem}-observer-v2.json').write_text(json.dumps({
            'closedAt': 'closed', 'runnerExitCode': 0, 'guardCleanupPassed': True,
            'runnerIdentityAfter': None, 'childIdentityAfter': None}))
        label = 'sol' if model == 'sol' else 'opus'
        (self.root / f'raw-{label}-g{group}.json').write_text('{"screens":[]}')

    def queue(self, command, **kwargs):
        if len(command) < 2 or Path(command[1]).name != 'audit_queue_v4.py':
            return self.actual_run(command, **kwargs)
        self.assertTrue(kwargs['check'])
        self.assertEqual(Path(command[1]).name, 'audit_queue_v4.py')
        self.assertEqual(command[-1], '1')
        model, group = command[2], int(command[3])
        self.calls.append((model, group))
        if self.failure and len(self.calls) == self.fail_at:
            if self.failure == 'subprocess':
                raise subprocess.CalledProcessError(1, command)
            if self.failure == 'interrupt':
                raise KeyboardInterrupt()
        self.complete(model, group)
        if self.failure == 'hash' and len(self.calls) == self.fail_at:
            self.artifact.write_text('changed')
        if self.failure in ('cleanup', 'live-child') and len(self.calls) == self.fail_at:
            file = self.root / f'{model}-g{group}-attempt-1-observer-v2.json'
            value = json.loads(file.read_text())
            if self.failure == 'cleanup': value['guardCleanupPassed'] = False
            else: value['childIdentityAfter'] = {'pid': 123}
            file.write_text(json.dumps(value))
        return subprocess.CompletedProcess(command, 0)

    def write_observed(self, path, data):
        self.ids.append(data.get('phaseId'))
        return self.writer(path, data)

    def run_script(self, source=NEW):
        script = self.root / 'continuation.py'
        script.write_text(source)
        # Actual exclusive_json and update_owned_json still perform file I/O.
        with patch.object(subprocess, 'run', side_effect=self.queue), \
             patch.object(guard, 'update_owned_json', side_effect=self.write_observed):
            runpy.run_path(str(script), run_name='__main__')

    def state(self):
        return json.loads((self.root / 'ordinary-continuation-v2.json').read_text())

    def test_old_contract_red_reproduced_before_any_queue(self):
        with self.assertRaisesRegex(KeyError, 'phaseId'): self.run_script(OLD)
        self.assertEqual(self.calls, [])
        old = json.loads((self.root / 'ordinary-continuation.json').read_text())
        self.assertEqual(old['status'], 'running')
        self.assertNotIn('phaseId', old)

    def test_valid_lifecycle_stable_unique_id_all_nine_once(self):
        self.run_script()
        r = self.state()
        self.assertEqual(r['status'], 'completed')
        self.assertEqual(len(r['completed']), 9)
        self.assertEqual(self.calls, [('kiro', 2), ('sol', 3), ('kiro', 3), ('sol', 4),
                                     ('kiro', 4), ('sol', 5), ('kiro', 5), ('sol', 6), ('kiro', 6)])
        self.assertTrue(r['phaseId'])
        self.assertEqual(set(self.ids), {r['phaseId']})
        self.assertTrue(r['closedAt'])
        other = self.root / 'other.json'
        guard.exclusive_json(other, {'phaseId': 'different-id'})
        self.assertNotEqual(r['phaseId'], json.loads(other.read_text())['phaseId'])

    def test_duplicate_start_preserves_receipt_and_starts_no_new_queue(self):
        self.run_script()
        path = self.root / 'ordinary-continuation-v2.json'
        before = path.read_bytes(); count = len(self.calls)
        with self.assertRaises(FileExistsError): self.run_script()
        self.assertEqual(path.read_bytes(), before)
        self.assertEqual(len(self.calls), count)

    def test_actual_writer_ownership_mismatch_refuses_overwrite(self):
        path = self.root / 'ownership.json'
        guard.exclusive_json(path, {'phaseId': 'owner', 'status': 'running'})
        before = path.read_bytes()
        with self.assertRaises(guard.GuardError): guard.update_owned_json(path, {'phaseId': 'foreign'})
        self.assertEqual(path.read_bytes(), before)

    def test_open_predecessor_stops_before_claim_or_queue(self):
        (self.root / 'sol-g2-attempt-1-queue-v2.json').write_text('{"closedAt":null,"exitCode":0}')
        with self.assertRaises(AssertionError): self.run_script()
        self.assertFalse((self.root / 'ordinary-continuation-v2.json').exists())
        self.assertEqual(self.calls, [])

    def assert_stopped(self, failure, exception, count=1):
        self.failure = failure; self.fail_at = count
        with self.assertRaises(exception): self.run_script()
        self.assertEqual(len(self.calls), count)
        self.assertEqual(self.state()['status'], 'stopped')
        self.assertEqual(len(self.state()['completed']), count - 1)
        self.assertEqual(set(self.ids), {self.state()['phaseId']})

    def test_first_queue_failure_stops_no_next_queue(self):
        self.assert_stopped('subprocess', subprocess.CalledProcessError)

    def test_later_queue_failure_preserves_completed_no_next_queue(self):
        self.assert_stopped('subprocess', subprocess.CalledProcessError, 2)

    def test_cleanup_failure_stops_no_next_queue(self):
        self.assert_stopped('cleanup', AssertionError)

    def test_live_child_identity_stops_no_next_queue(self):
        self.assert_stopped('live-child', AssertionError)

    def test_mandatory_hash_failure_stops_no_next_queue(self):
        self.assert_stopped('hash', RuntimeError)

    def test_interruption_records_stopped_no_next_queue(self):
        self.assert_stopped('interrupt', KeyboardInterrupt)


if __name__ == '__main__': unittest.main()
