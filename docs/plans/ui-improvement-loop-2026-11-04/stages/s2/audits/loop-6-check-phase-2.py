import subprocess,pathlib,json,os,hashlib,time
out=pathlib.Path("output/ui-loop/s2/loop-6")
bun=pathlib.Path(".cache/bun-checker/bun-v1.4.3-bun-darwin-aarch64/bun").resolve()
assert bun.exists()
env=dict(os.environ,VITEST_MAX_WORKERS="1",BUN_OPTIONS="--no-env-file",NEXT_DIST_DIR=".next-build")
env["PATH"]=str(bun.parent)+os.pathsep+env["PATH"]
ts=pathlib.Path("tsconfig.json");original=ts.read_bytes();results=[]
commands=[('focused', ['node', 'node_modules/vitest/vitest.mjs', 'run', 'src/features/finishedGoods/jobScan', 'src/features/finishedGoods/PackageScanScreen.test.tsx', 'src/features/finishedGoods/BarcodeCameraBox.test.tsx', 'src/features/finishedGoods/BarcodeImagePicker.test.tsx', 'src/features/finishedGoods/BarcodeCropControls.test.tsx', 'src/features/finishedGoods/BarcodeLocationImage.test.tsx', 'src/features/finishedGoods/useBarcodeCamera.test.tsx', 'src/features/finishedGoods/DestinationScanner.test.tsx', '--reporter=json', '--outputFile=output/ui-loop/s2/loop-6/focused-attempt-4.json']), ('navigation', ['pnpm', 'check:navigation']), ('lint', ['pnpm', 'lint']), ('typegen', ['node', 'node_modules/next/dist/bin/next', 'typegen']), ('typecheck', ['/Users/macbook/.t3/worktrees/industrial-sas/t3-a57a18b9/.cache/bun-checker/bun-v1.4.3-bun-darwin-aarch64/bun', '--check', '--no-pretty']), ('a11y', ['node', 'node_modules/vitest/vitest.mjs', 'run', '--project', 'a11y'])]
try:
 for name,cmd in commands:
  start=time.time()
  with (out/(name+"-attempt-2.log")).open("w") as log:r=subprocess.run(cmd,env=env,stdout=log,stderr=subprocess.STDOUT)
  results.append({"check":name,"command":cmd,"exitCode":r.returncode,"durationSeconds":round(time.time()-start,2)})
  print(name,r.returncode,flush=True)
finally:
 ts.write_bytes(original)
 (out/"static-checks-attempt-2.json").write_text(json.dumps({"sourceCommit":subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip(),"results":results,"tsconfigSha256":hashlib.sha256(ts.read_bytes()).hexdigest()},indent=2)+"\n")
raise SystemExit(any(x["exitCode"] for x in results))
