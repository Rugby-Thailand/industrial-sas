import subprocess,pathlib,json,os,signal,time,hashlib
out=pathlib.Path("output/ui-loop/s2/loop-8")
source=subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip()
assert source == json.loads((out/"source-ready.json").read_text())["sourceCommit"]
assert not subprocess.check_output(["git","diff","--name-only","HEAD","--","src","messages","convex"])
subprocess.run(["node","--input-type=module","-e",'process.loadEnvFile(".env.local"); if (!/^http:\\/\\/(127\\.0\\.0\\.1|localhost):\\d+$/.test(process.env.NEXT_PUBLIC_CONVEX_URL ?? "") || !process.env.CLERK_SECRET_KEY?.startsWith("sk_test_") || process.env.ALLOW_LOCAL_TEST_SEED !== "true") throw Error("Local TEST verification failed");'],check=True)
listeners=subprocess.run(["lsof","-t","-iTCP:3172","-sTCP:LISTEN"],capture_output=True,text=True).stdout.split()
for value in listeners:
 pid=int(value);assert pid==49757, "Unexpected assigned-port listener"
 cwd=subprocess.check_output(["lsof","-a","-p",value,"-d","cwd","-Fn"],text=True)
 assert "n"+str(pathlib.Path.cwd()) in cwd
 identity=subprocess.check_output(["ps","-p",value,"-o","lstart=,comm="],text=True).strip()
 assert "Sat Nov  7 09:51:40 2026" in identity and "next-server" in identity, "Owned frontend start identity changed"
 os.kill(pid,signal.SIGTERM)
for _ in range(50):
 if subprocess.run(["lsof","-t","-iTCP:3172","-sTCP:LISTEN"],capture_output=True).returncode!=0:break
 time.sleep(.2)
else:raise RuntimeError("Owned frontend did not stop")
ts=pathlib.Path("tsconfig.json");original=ts.read_bytes();env=dict(os.environ,NEXT_DIST_DIR=".next-build")
command=["node","node_modules/next/dist/bin/next","build","--webpack"]
started=time.time();code=None
try:
 with (out/"build-attempt-1.log").open("w") as log:code=subprocess.run(command,env=env,stdout=log,stderr=subprocess.STDOUT).returncode
finally:
 ts.write_bytes(original)
 (out/"build-attempt-1-provenance.json").write_text(json.dumps({"sourceCommit":source,"command":command,"exitCode":code,"durationSeconds":round(time.time()-started,2),"tsconfigSha256":hashlib.sha256(ts.read_bytes()).hexdigest(),"stoppedOwnedFrontendPids":[int(x) for x in listeners],"backendLifecycleTouched":False},indent=2)+"\n")
if code:raise SystemExit(code)
with (out/"package-feedback-assets.log").open("w") as log:subprocess.run(["node","scripts/ui-loop/stage2/package-feedback-assets.mjs"],stdout=log,stderr=subprocess.STDOUT,check=True)
print("Build and read-only barcode assets complete",flush=True)
