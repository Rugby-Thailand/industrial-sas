"""Auth-free/process-free identity and receipt tests; no real audit or caffeinate."""
import copy
import json
from pathlib import Path
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from audit_guard_v2 import (GuardError, System, binding_path, exclusive_json, finish_guard,
                            start_guard)
from audit_observer_v4 import expected_identity, verify_lock


def snap(pid, parent, executable):
    return {"pid": pid, "parentPid": parent, "startIdentity": f"start-{pid}",
            "cwd": "/work", "executables": [executable]}


def expected(s, executable):
    return {k: s[k] for k in ("pid", "parentPid", "startIdentity", "cwd")} | {
        "executable": executable}


class FakeProcess:
    def __init__(self, system):
        self.system, self.pid, self.code = system, 99, None

    def poll(self):
        return self.code

    def terminate(self):
        self.system.signals.append(self.pid)
        self.code = -15
        self.system.states[self.pid] = None

    def wait(self, timeout=None):
        if self.code is None:
            self.code = 0
            self.system.states[self.pid] = None
        return self.code


class FakeSystem:
    def __init__(self):
        self.states = {1: snap(1, 9, "/python"), 9: snap(9, 0, "/python"),
                       2: snap(2, 1, "/node"), 3: snap(3, 2, "/codex")}
        self.commands, self.signals, self.on_spawn = [], [], None

    def snapshot(self, pid):
        return copy.deepcopy(self.states.get(pid))

    def spawn_guard(self, command):
        self.commands.append(command)
        self.states[99] = snap(99, 1, "/usr/bin/caffeinate")
        if self.on_spawn:
            self.on_spawn(self)
        return FakeProcess(self)


class GuardTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="s2-guard-auth-free-")
        self.addCleanup(self.tmp.cleanup)
        self.directory = Path(self.tmp.name)
        self.system = FakeSystem()
        self.context = {"version": 2, "phaseId": "fresh-attempt-2", "model": "sol",
                        "group": 1, "attempt": 2, "sourceCommit": "frozen-source",
                        "deadlineMs": 1800000, "ownerPid": 1, "cwd": "/work",
                        "fairLockAcquired": True, "closedAt": None,
                        "runner": expected(self.system.states[2], "/node"),
                        "child": expected(self.system.states[3], "/codex")}
        self.life = binding_path(self.directory, "sol", 1, 2)
        self.receipt = self.directory / "sol-g1-attempt-2-keep-awake-v2.json"
        exclusive_json(self.life, self.context)

    def start(self):
        return start_guard(self.system, self.life, self.context, self.receipt)

    def assert_withheld(self):
        with self.assertRaises(GuardError):
            self.start()
        self.assertEqual(self.system.commands, [])
        self.assertEqual(self.system.signals, [])

    def test_verified_child_guard_and_normal_cleanup(self):
        process, receipt = self.start()
        self.assertEqual(self.system.commands, [["/usr/bin/caffeinate", "-i", "-s", "-w", "3"]])
        self.assertEqual(receipt["deadlineMsUnchanged"], 1800000)
        self.assertFalse(receipt["globalPowerSettingsChanged"])
        self.assertTrue(receipt["verifiedImmediatelyBeforeSpawnAt"])
        self.assertTrue(receipt["verifiedImmediatelyAfterSpawnAt"])
        self.system.states[3] = None
        self.assertTrue(finish_guard(self.system, process, receipt, self.receipt))
        final = json.loads(self.receipt.read_text())
        self.assertTrue(final["exactOwnedChildGone"])
        self.assertTrue(final["exactOwnedGuardGone"])
        self.assertEqual(self.system.signals, [])

    def test_stale_child_pid(self):
        self.system.states[3]["pid"] = 300
        self.assert_withheld()

    def test_stale_child_start(self):
        self.system.states[3]["startIdentity"] = "reused-pid"
        self.assert_withheld()

    def test_wrong_child_cwd(self):
        self.system.states[3]["cwd"] = "/other-worktree"
        self.assert_withheld()

    def test_wrong_child_parent(self):
        self.system.states[3]["parentPid"] = 200
        self.assert_withheld()

    def test_wrong_resolved_child_executable(self):
        self.system.states[3]["executables"] = ["/other/codex"]
        self.assert_withheld()

    def test_gone_child(self):
        self.system.states[3] = None
        self.assert_withheld()

    def test_stale_runner_start(self):
        self.system.states[2]["startIdentity"] = "reused-runner"
        self.assert_withheld()

    def test_wrong_runner_cwd(self):
        self.system.states[2]["cwd"] = "/other-worktree"
        self.assert_withheld()

    def test_wrong_runner_parent(self):
        self.system.states[2]["parentPid"] = 200
        self.assert_withheld()

    def test_wrong_resolved_runner_executable(self):
        self.system.states[2]["executables"] = ["/other/node"]
        self.assert_withheld()

    def test_gone_runner(self):
        self.system.states[2] = None
        self.assert_withheld()

    def test_old_attempt_content_is_rejected(self):
        stale = {**self.context, "attempt": 1}
        self.life.write_text(json.dumps(stale))
        self.assert_withheld()

    def test_old_phase_nonce_is_rejected(self):
        self.life.write_text(json.dumps({**self.context, "phaseId": "old-phase"}))
        self.assert_withheld()

    def test_changed_deadline_is_rejected(self):
        self.life.write_text(json.dumps({**self.context, "deadlineMs": 3600000}))
        self.assert_withheld()

    def test_changed_source_is_rejected(self):
        self.life.write_text(json.dumps({**self.context, "sourceCommit": "different-source"}))
        self.assert_withheld()

    def test_kiro_first_attempt_keeps_twenty_minute_binding(self):
        self.context.update(model="kiro", attempt=1, phaseId="fresh-kiro-1", deadlineMs=1200000)
        self.life = binding_path(self.directory, "kiro", 1, 1)
        self.receipt = self.directory / "kiro-g1-attempt-1-keep-awake-v2.json"
        exclusive_json(self.life, self.context)
        _, receipt = self.start()
        self.assertEqual(receipt["deadlineMsUnchanged"], 1200000)
        self.assertEqual(receipt["attempt"], 1)

    def test_legacy_lifecycle_and_supplement_are_never_loaded(self):
        legacy = self.directory / "sol-lifecycle-g1.json"
        exclusive_json(legacy, self.context)
        with self.assertRaises(GuardError):
            start_guard(self.system, legacy, self.context, self.receipt)
        self.assertEqual(self.system.commands, [])

    def test_wrong_attempt_receipt_path_is_rejected(self):
        old = self.directory / "sol-g1-attempt-1-keep-awake-v2.json"
        with self.assertRaises(GuardError):
            start_guard(self.system, self.life, self.context, old)
        self.assertFalse(old.exists())
        self.assertEqual(self.system.commands, [])

    def test_existing_receipt_is_preserved(self):
        self.receipt.write_bytes(b"old exact receipt")
        with self.assertRaises(FileExistsError):
            self.start()
        self.assertEqual(self.receipt.read_bytes(), b"old exact receipt")
        self.assertEqual(self.system.commands, [])

    def test_duplicate_guard_has_no_second_spawn(self):
        self.start()
        original = self.receipt.read_bytes()
        with self.assertRaises(FileExistsError):
            self.start()
        self.assertEqual(len(self.system.commands), 1)
        self.assertEqual(self.receipt.read_bytes(), original)

    def test_child_identity_change_after_spawn_stops_only_own_guard(self):
        self.system.on_spawn = lambda system: system.states[3].update(startIdentity="changed")
        with self.assertRaises(GuardError):
            self.start()
        self.assertEqual(self.system.signals, [99])
        self.assertNotIn(2, self.system.signals)
        self.assertNotIn(3, self.system.signals)
        self.assertTrue(json.loads(self.receipt.read_text())["exactOwnedGuardGone"])

    def test_gone_child_after_spawn_stops_only_own_guard(self):
        self.system.on_spawn = lambda system: system.states.update({3: None})
        with self.assertRaises(GuardError):
            self.start()
        self.assertEqual(self.system.signals, [99])

    def test_changed_guard_identity_is_never_signalled(self):
        self.system.on_spawn = lambda system: system.states[99].update(parentPid=800)
        with self.assertRaises(GuardError):
            self.start()
        self.assertEqual(self.system.signals, [])
        self.assertIn("no signal", json.loads(self.receipt.read_text())["guardCleanup"])

    def test_live_child_at_runner_end_is_reported_not_killed(self):
        process, receipt = self.start()
        self.assertFalse(finish_guard(self.system, process, receipt, self.receipt))
        self.assertEqual(self.system.signals, [99])
        self.assertIsNotNone(self.system.states[3])

    def test_no_fair_lock_flag_withholds_guard(self):
        self.life.write_text(json.dumps({**self.context, "fairLockAcquired": False}))
        self.assert_withheld()

    def test_closed_lifecycle_withholds_guard(self):
        self.life.write_text(json.dumps({**self.context, "closedAt": "already closed"}))
        self.assert_withheld()

    def test_fair_owner_must_be_live_ancestor_in_exact_worktree(self):
        self.assertEqual(verify_lock(self.system, "9 /work", "/work", 1), 9)
        with self.assertRaises(GuardError):
            verify_lock(self.system, "9 /other", "/work", 1)
        with self.assertRaises(GuardError):
            verify_lock(self.system, "2 /work", "/work", 1)

    def test_observer_refuses_unresolved_executable(self):
        with self.assertRaises(GuardError):
            expected_identity(self.system.snapshot(3), "/different/codex", 2, "/work")

    def test_system_adapter_uses_actual_txt_mapping_not_display_name(self):
        outputs = [
            SimpleNamespace(returncode=0, stdout="2 Sat Nov  7 10:46:23 2026 codex\n"),
            SimpleNamespace(returncode=0, stdout="p3\nfcwd\nn/work\nftxt\nn/codex\nftxt\nn/other/library\n"),
        ]
        with patch("audit_guard_v2.subprocess.run", side_effect=outputs):
            identity = System().snapshot(3)
        self.assertEqual(identity["parentPid"], 2)
        self.assertEqual(identity["cwd"], "/work")
        self.assertIn("/codex", identity["executables"])
        self.assertNotIn("codex", identity["executables"])

    def test_system_adapter_reports_gone_pid_without_lsof(self):
        with patch("audit_guard_v2.subprocess.run", return_value=SimpleNamespace(returncode=1, stdout="")) as run:
            self.assertIsNone(System().snapshot(3))
        self.assertEqual(run.call_count, 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
