import subprocess
subprocess.run(['node','output/ui-loop/s2/loop-7/bind-probe.mjs','after'],check=True)
subprocess.run(['python3','output/ui-loop/s2/loop-7/capture-phase.py','1','3'],check=True)
