import subprocess,pathlib,json,os,hashlib,time
out=pathlib.Path("output/ui-loop/s2/loop-6")
bun=pathlib.Path(".cache/bun-checker/bun-v1.4.3-bun-darwin-aarch64/bun").resolve()
assert bun.exists()
env=dict(os.environ,VITEST_MAX_WORKERS="1",BUN_OPTIONS="--no-env-file",NEXT_DIST_DIR=".next-build")
env["PATH"]=str(bun.parent)+os.pathsep+env["PATH"]
ts=pathlib.Path("tsconfig.json");original=ts.read_bytes();results=[]
commands=[("editor-caller",["node","node_modules/vitest/vitest.mjs","run","src/features/finishedGoods/jobScan/JobScanRecordEditor.test.tsx","--reporter=json","--outputFile=output/ui-loop/s2/loop-6/editor-caller-attempt-1.json"]),("navigation",["pnpm","check:navigation"]),("lint",["pnpm","lint"]),("typegen",["node","node_modules/next/dist/bin/next","typegen"]),("typecheck",[str(bun),"--check","--no-pretty"]),("a11y",["node","node_modules/vitest/vitest.mjs","run","--project","a11y"])]
try:
 for name,cmd in commands:
  start=time.time()
  with (out/(name+"-attempt-1.log")).open("w") as log:r=subprocess.run(cmd,env=env,stdout=log,stderr=subprocess.STDOUT)
  results.append({"check":name,"command":cmd,"exitCode":r.returncode,"durationSeconds":round(time.time()-start,2)})
  print(name,r.returncode,flush=True)
finally:
 ts.write_bytes(original)
 (out/"static-checks-attempt-1.json").write_text(json.dumps({"results":results,"tsconfigSha256":hashlib.sha256(ts.read_bytes()).hexdigest()},indent=2)+"\n")
raise SystemExit(any(x["exitCode"] for x in results))
