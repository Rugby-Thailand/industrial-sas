from pathlib import Path
import os,subprocess,time,json,hashlib
p=Path("output/ui-loop/s2/loop-13")
command=['node', 'node_modules/vitest/vitest.mjs', 'run', 'src/features/finishedGoods/jobScan', 'src/features/finishedGoods/PackageScanScreen.test.tsx', 'src/features/finishedGoods/BarcodeCameraBox.test.tsx', 'src/features/finishedGoods/BarcodeImagePicker.test.tsx', 'src/features/finishedGoods/BarcodeCropControls.test.tsx', 'src/features/finishedGoods/BarcodeLocationImage.test.tsx', 'src/features/finishedGoods/useBarcodeCamera.test.tsx', 'src/features/finishedGoods/DestinationScanner.test.tsx', 'src/components/providers/AppProviders.test.tsx', 'src/components/providers/HrAccessProvider.test.tsx', 'src/components/system/WebVitals.test.tsx', 'src/app/[locale]/error.test.tsx', 'src/app/[locale]/(desktop)/error.test.tsx', 'tests/integration/vercel-source-upload.integration.test.ts', 'src/features/finishedGoods/MoveScreen.test.tsx', 'src/features/finishedGoods/PackingScreen.test.tsx', 'src/features/finishedGoods/StackScreen.test.tsx', 'src/features/hr/selfService.test.ts', 'src/lib/csv.test.ts', '--reporter=json', '--outputFile=output/ui-loop/s2/loop-13/focused-attempt-1.json']
paths=subprocess.check_output(['git','ls-files','src','messages','convex','package.json','pnpm-lock.yaml','next.config.ts'],text=True).splitlines()
paths += subprocess.check_output(['git','ls-files','tests','scripts/ui-loop/stage2'],text=True).splitlines()
paths = sorted(set(paths))
hashes={f:hashlib.sha256(Path(f).read_bytes()).hexdigest() for f in paths}
(p/'focused-attempt-1-source.json').open('x').write(json.dumps({'bindingTiming':'Before execution','files':hashes},indent=2)+'\n')
start=time.monotonic()
with (p/"focused-attempt-1.log").open("x") as log:r=subprocess.run(command,env={**os.environ,"VITEST_MAX_WORKERS":"1"},stdout=log,stderr=subprocess.STDOUT)
(p/"focused-attempt-1-command.json").write_text(json.dumps({"command":command,"exitCode":r.returncode,"seconds":time.monotonic()-start},indent=2)+"\n")
after={f:hashlib.sha256(Path(f).read_bytes()).hexdigest() for f in paths}
(p/'focused-attempt-1-postcheck.json').open('x').write(json.dumps({'sourceEqual':after==hashes,'files':after},indent=2)+'\n')
assert after==hashes, 'source changed during focused caller phase'
print("Focused caller phase exit",r.returncode,flush=True)
raise SystemExit(r.returncode)
