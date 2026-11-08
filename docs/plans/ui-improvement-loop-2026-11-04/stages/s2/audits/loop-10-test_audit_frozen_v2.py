import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from audit_frozen_v2 import verify_frozen


class FrozenTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix="s2-freeze-auth-free-")
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.out = self.root / "evidence"
        self.out.mkdir()
        (self.root / "source.ts").write_text("same source")
        (self.root / "runner.mjs").write_text("same runner with unchanged deadline")
        (self.out / "runtime.json").write_text("full runtime")
        (self.out / "prompt.md").write_text("same prompt and mandatory full inputs")
        (self.out / "original-freeze-receipt.json").write_text("must not overwrite")
        sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
        source = hashlib.sha256(("source.ts\0" + sha(self.root / "source.ts") + "\n").encode()).hexdigest()
        provenance = {"sourceCommit": "same-head", "productionSourceSha256": source,
                      "artifacts": {"runtime.json": sha(self.out / "runtime.json")},
                      "harnessSha256": {"runner.mjs": sha(self.root / "runner.mjs")}}
        binding = {"sourceCommit": "same-head", "runnerHashes": provenance["harnessSha256"],
                   "frozenInputs": provenance["artifacts"],
                   "promptsAndManifests": {"prompt.md": sha(self.out / "prompt.md")}}
        (self.out / "provenance.json").write_text(json.dumps(provenance))
        (self.out / "blind-input-binding.json").write_text(json.dumps(binding))

    def git(self, args):
        return {"rev-parse": "same-head\n", "ls-files": "source.ts\n", "diff": ""}[args[0]]

    def test_equal_source_inputs_and_deadline_runner_readonly(self):
        before = {p: p.read_bytes() for p in self.root.rglob("*") if p.is_file()}
        result = verify_frozen(self.root, self.out, self.git)
        self.assertTrue(result["allBytesEqual"])
        self.assertFalse(result["writesPerformed"])
        self.assertEqual(before, {p: p.read_bytes() for p in self.root.rglob("*") if p.is_file()})

    def test_changed_mandatory_input_rejected(self):
        (self.out / "runtime.json").write_text("projection instead of full runtime")
        with self.assertRaisesRegex(RuntimeError, "artifacts differs"):
            verify_frozen(self.root, self.out, self.git)

    def test_changed_prompt_rejected(self):
        (self.out / "prompt.md").write_text("changed prompt")
        with self.assertRaisesRegex(RuntimeError, "promptsAndManifests differs"):
            verify_frozen(self.root, self.out, self.git)

    def test_changed_source_rejected(self):
        (self.root / "source.ts").write_text("different source")
        with self.assertRaisesRegex(RuntimeError, "fingerprint differs"):
            verify_frozen(self.root, self.out, self.git)

    def test_changed_runner_deadline_rejected(self):
        (self.root / "runner.mjs").write_text("extended deadline")
        with self.assertRaisesRegex(RuntimeError, "harness differs"):
            verify_frozen(self.root, self.out, self.git)

    def test_changed_head_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "source commit differs"):
            verify_frozen(self.root, self.out, lambda args: "different-head")


if __name__ == "__main__":
    unittest.main(verbosity=2)
