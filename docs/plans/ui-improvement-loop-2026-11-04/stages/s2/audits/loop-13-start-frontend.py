from pathlib import Path
import json,subprocess,os,hashlib,datetime
out=Path('output/ui-loop/s2/loop-13');r=json.loads((out/'build-current-source-verification.json').read_text());assert r['buildExitCode']==0
assert subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()==r['sourceCommit']
assert Path('.next-build/BUILD_ID').read_text().strip()==r['buildId']
listener=subprocess.run(['lsof','-nP','-iTCP:3172','-sTCP:LISTEN','-Fp'],text=True,capture_output=True)
assert listener.returncode==1 and not listener.stdout,'Port3172 occupied; no signal/retry'
command=['node','node_modules/next/dist/bin/next','start','--port','3172']
(out/'frontend-launch.json').open('x').write(json.dumps({'pid':os.getpid(),'parent':os.getppid(),'sourceCommit':r['sourceCommit'],'buildId':r['buildId'],'cwd':str(Path.cwd()),'command':command,'NEXT_DIST_DIR':'.next-build','binding':'default','startedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'portFree':True},indent=2)+'\n')
os.environ['NEXT_DIST_DIR']='.next-build';os.execvp(command[0],command)
