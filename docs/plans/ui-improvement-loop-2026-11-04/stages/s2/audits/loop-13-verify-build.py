from pathlib import Path
import json,hashlib,subprocess
out=Path('output/ui-loop/s2/loop-13');sha=lambda p:hashlib.sha256(Path(p).read_bytes()).hexdigest()
a=json.loads((out/'root-reconciliation-and-build-disposition.json').read_text());r=json.loads((out/'build-attempt-1-provenance.json').read_text());assert r['exitCode']==0 and r['sourceCommit']==a['sourceCommit']
for x in a['inputs']:assert sha(x['path'])==x['sha256']
assert subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()==a['sourceCommit']
files=json.loads((out/'source-files.json').read_text());assert all(sha(f)==h for f,h in files.items())
assert not subprocess.check_output(['git','diff','--name-only','HEAD','--','src','messages','convex','package.json','pnpm-lock.yaml','next.config.ts'])
assert sha('tsconfig.json')==r['tsconfigBeforeSha256']==r['tsconfigAfterSha256']
assets=json.loads((out/'barcode-assets-before-build.json').read_text());verified=[]
for f in assets['files']:
 assert sha(f['path'])==f['sha256']==sha(f['preservedPath']);verified.append(f)
assert sha('scripts/ui-loop/stage2/package-feedback-assets.mjs')==assets['generatorSha256']
backend=Path('/tmp/industrial-sas-ui-backend-ready.json');assert backend.read_bytes()==(out/'build-backend-before.json').read_bytes()
(out/'build-backend-after.json').open('xb').write(backend.read_bytes())
prior=json.loads((out/'prior-build-preservation.json').read_text());assert prior['allBytesEqualAfterRename']
assert (Path(prior['preservedDirectory'])/'BUILD_ID').read_text().strip()==prior['priorBuildId']
old=Path('output/ui-loop/s2/loop-12');originals=json.loads((old/'pre-repair-preservation.json').read_text())['files']
assert all(sha(old/p)==v['sha256'] for p,v in originals.items())
receipt={'sourceCommit':a['sourceCommit'],'buildId':Path('.next-build/BUILD_ID').read_text().strip(),'buildExitCode':0,'sourceHashesEqual':len(files),'tsconfigRestoredSha256':sha('tsconfig.json'),'barcodeAssetAndReceiptBytesEqual':verified,'preservedOldBuild':{'receiptSha256':sha(out/'prior-build-preservation.json'),'files':len(prior['files']),'buildId':prior['priorBuildId']},'allLoop12OriginalArtifactsUnchanged':len(originals),'backendBeforeAfterEqual':True,'backendReadySha256':sha(backend),'frontendStartup':'Pending; no build-to-runtime inference','packageAssignment':'CLOSED'}
(out/'build-current-source-verification.json').open('x').write(json.dumps(receipt,indent=2)+'\n');print(json.dumps({k:receipt[k] for k in ['sourceCommit','buildId','buildExitCode','sourceHashesEqual','allLoop12OriginalArtifactsUnchanged']},indent=2))
