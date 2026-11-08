"""No model/auth/process action can precede the single-attempt admission check."""
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch
from audit_guard_v2 import GuardError
from audit_observer_v5 import run

class AdmissionTests(unittest.TestCase):
    def test_rejects_prior_loop_retry_authorization_before_identity_work(self):
        with patch('audit_observer_v5.System', side_effect=AssertionError('must not inspect processes')):
            for model in ['sol','kiro']:
                for attempt in [0,2,3]:
                    with self.subTest(model=model,attempt=attempt):
                        with self.assertRaisesRegex(GuardError,'one ordinary attempt'):
                            run(model,1,attempt)
    def test_first_sol_g1_reaches_normal_identity_gate(self):
        with patch('audit_observer_v5.System', side_effect=RuntimeError('normal identity gate reached')):
            with self.assertRaisesRegex(RuntimeError,'normal identity gate reached'):
                run('sol',1,1)
    def test_queue_rejects_second_attempt_without_receipt_or_wrapper(self):
        result=subprocess.run([sys.executable,str(Path(__file__).with_name('audit_queue_v5.py')),'sol','1','2'],capture_output=True,text=True,timeout=10)
        self.assertNotEqual(result.returncode,0)
        self.assertIn('Additional attempt not authorized',result.stderr)
        self.assertFalse(Path(__file__).with_name('sol-g1-attempt-2-queue-v2.json').exists())

if __name__=='__main__':unittest.main()
