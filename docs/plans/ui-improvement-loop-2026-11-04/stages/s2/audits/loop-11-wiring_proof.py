"""Actual observer.run; only temporary files and fake process/system ports."""
from pathlib import Path
from contextlib import ExitStack
from unittest.mock import patch
from types import SimpleNamespace
import hashlib
import json
import os
import tempfile
import unittest

import audit_observer_v5 as observer
from audit_guard_v2 import GuardError


class WiringProof(unittest.TestCase):
    def exercise(self, model, hash_state="valid"):
        original_cwd = Path.cwd()
        original_read = Path.read_text
        with tempfile.TemporaryDirectory() as directory, ExitStack() as stack:
            root = Path(directory).resolve()
            os.chdir(root)
            stack.callback(os.chdir, original_cwd)
            out = root / "output/ui-loop/s2/loop-11"
            out.mkdir(parents=True)
            group = 3
            stem = f"{model}-g{group}-attempt-1"
            sol = Path("scripts/ui-loop/stage2/audit-sol.mjs")
            kiro = Path("output/ui-loop/s2/loop-11/frozen-inputs/audit-kiro.mjs")
            hashes = {}
            for path in (sol, kiro):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("// Inert fixture; never executed.\n")
                hashes[str(path)] = hashlib.sha256(path.read_bytes()).hexdigest()
            expected_path = sol if model == "sol" else kiro
            if hash_state == "wrong":
                hashes[str(expected_path)] = "0" * 64
            elif hash_state == "missing":
                del hashes[str(expected_path)]
            (out / "blind-input-binding.json").write_text(json.dumps({"runnerHashes": hashes}))
            (out / "source-ready.json").write_text(json.dumps({"sourceCommit": "fixture-head"}))
            (out / f"{stem}-queue-v2.json").write_text(json.dumps({
                "phaseId": f"fixture-{model}-{hash_state}", "model": model,
                "group": group, "attempt": 1,
            }))

            node = str(Path("/fixture/bin/node").resolve())
            executable = str(Path("/fixture/bin/codex" if model == "sol"
                                  else "/Users/macbook/.local/bin/kiro-cli").resolve())

            class FakeSystem:
                running = True

                def snapshot(self, pid):
                    if not self.running:
                        return None
                    if pid not in (4242, 4243):
                        raise AssertionError("Unexpected process identity request")
                    return {"pid": pid, "parentPid": os.getpid() if pid == 4242 else 4242,
                            "startIdentity": f"fixture-start-{pid}", "cwd": str(root),
                            "executables": [node if pid == 4242 else executable]}

                def spawn_guard(self, command):
                    raise AssertionError("No real or fake native guard launch in this wiring proof")

            system = FakeSystem()

            class FakeRunner:
                pid = 4242

                def poll(self):
                    return None if system.running else 0

                def wait(self):
                    system.running = False
                    return 0

            def read(path, *args, **kwargs):
                if str(path) == "/tmp/industrial-sas-ui-heavy.owner":
                    return f"123 {root}"
                return original_read(path, *args, **kwargs)

            def check_output(command, **kwargs):
                self.assertEqual(command, ["git", "rev-parse", "HEAD"])
                return "fixture-head\n"

            def process_query(command, **kwargs):
                self.assertEqual(command, ["pgrep", "-P", "4242"])
                return SimpleNamespace(stdout="4243\n", returncode=0)

            stack.enter_context(patch.object(observer, "OUT", out))
            stack.enter_context(patch.object(Path, "read_text", read))
            stack.enter_context(patch.object(observer, "System", return_value=system))
            stack.enter_context(patch.object(observer, "verify_lock", return_value=123))
            stack.enter_context(patch.object(observer, "verify_frozen", return_value={"fixtureOnly": True}))
            stack.enter_context(patch.object(observer.shutil, "which", side_effect=lambda name: "/fixture/bin/" + name))
            stack.enter_context(patch.object(observer.subprocess, "check_output", side_effect=check_output))
            stack.enter_context(patch.object(observer.subprocess, "run", side_effect=process_query))
            popen = stack.enter_context(patch.object(observer.subprocess, "Popen", return_value=FakeRunner()))
            start = stack.enter_context(patch.object(observer, "start_guard", return_value=(object(), {"fixtureOnly": True})))
            finish = stack.enter_context(patch.object(observer, "finish_guard", return_value=True))

            if hash_state == "valid":
                self.assertEqual(observer.run(model, group, 1), 0)
                popen.assert_called_once_with([node, str(expected_path), "11", "3"], cwd=str(root))
                start.assert_called_once()
                finish.assert_called_once()
                receipt = json.loads((out / f"{stem}-observer-v2.json").read_text())
                self.assertEqual(receipt["runner"]["pid"], 4242)
                self.assertEqual(receipt["child"]["pid"], 4243)
                self.assertIsNone(receipt["runnerIdentityAfter"])
                self.assertIsNone(receipt["childIdentityAfter"])
                self.assertEqual(receipt["deadlineMs"], 1800000 if model == "sol" else 1200000)
            else:
                with self.assertRaises(GuardError if hash_state == "wrong" else KeyError):
                    observer.run(model, group, 1)
                popen.assert_not_called()
                start.assert_not_called()
                finish.assert_not_called()
                self.assertFalse((out / f"{stem}-observer-v2.json").exists())

    def test_sol_actual_run_uses_exact_runner_loop_and_group(self):
        self.exercise("sol")

    def test_kiro_actual_run_uses_stage_owned_runner_loop_and_group(self):
        self.exercise("kiro")

    def test_sol_wrong_hash_refuses_before_popen(self):
        self.exercise("sol", "wrong")

    def test_kiro_wrong_hash_refuses_before_popen(self):
        self.exercise("kiro", "wrong")

    def test_sol_missing_hash_refuses_before_popen(self):
        self.exercise("sol", "missing")

    def test_kiro_missing_hash_refuses_before_popen(self):
        self.exercise("kiro", "missing")


if __name__ == "__main__":
    unittest.main(verbosity=2)
