import json,os,pathlib,socket,subprocess,time
out=pathlib.Path('output/ui-loop/s2/loop-11')
ports=[3190,3199,3219]
for port in ports:
 with socket.socket() as s:
  s.bind(('127.0.0.1',port))
env=dict(os.environ,VITEST_MAX_WORKERS='1',WORKSPACE_PORT='3190',BARCODE_PORT='3199',PLAYWRIGHT_JSON_OUTPUT_FILE=str(out.resolve()/'barcode-browser-attempt-1.json'))
env.pop('CI',None)
env.pop('PLAYWRIGHT_DIAGNOSTIC_RETRIES',None)
command=['pnpm','exec','playwright','test','--config','playwright.workspace.config.ts','tests/e2e/workspace/barcode.spec.ts','tests/e2e/workspace/barcode-scanning.spec.ts','tests/e2e/workspace/location-image-ai.spec.ts','--workers=1','--retries=0']
started=time.time()
with (out/'barcode-browser-attempt-1.log').open('w') as log:
 result=subprocess.run(command,env=env,stdout=log,stderr=subprocess.STDOUT)
receipt={'command':command,'sourceCommit':subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip(),'productionBuildId':pathlib.Path('.next-build/BUILD_ID').read_text().strip(),'harness':'Credential-free Vite real components/decoder; synthetic adapter, not production-backend evidence','portsVerifiedFreeBefore':ports,'exitCode':result.returncode,'elapsedSeconds':round(time.time()-started,2),'retries':0,'workers':1,'authCalls':0,'businessWrites':0}
(out/'barcode-browser-attempt-1-exit.json').write_text(json.dumps(receipt,indent=2)+'\n')
raise SystemExit(result.returncode)
