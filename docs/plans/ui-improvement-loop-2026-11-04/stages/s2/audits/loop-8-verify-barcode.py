from pathlib import Path
import json,hashlib
out=Path('output/ui-loop/s2/loop-8');report=out/'barcode-browser-attempt-1.json';d=json.loads(report.read_text());receipt=json.loads((out/'barcode-browser-attempt-1-exit.json').read_text())
assert receipt['exitCode']==0
cases=[]
def visit(suite):
 for spec in suite.get('specs',[]):
  for test in spec['tests']:
   cases.append({'file':spec['file'],'title':spec['title'],'project':test['projectName'],'status':test['status'],'attemptStatuses':[r['status'] for r in test['results']]})
 for child in suite.get('suites',[]):visit(child)
for suite in d['suites']:visit(suite)
assert len(cases)==28 and all(c['status']=='expected' and c['attemptStatuses']==['passed'] for c in cases)
assert d['stats']['expected']==28 and all(d['stats'][k]==0 for k in ['skipped','unexpected','flaky']) and not d.get('errors')
summary={'sourceCommit':receipt['sourceCommit'],'productionBuildId':receipt['productionBuildId'],'rawReport':str(report),'rawReportSha256':hashlib.sha256(report.read_bytes()).hexdigest(),'stats':d['stats'],'reportErrors':d.get('errors',[]),'cases':cases,'executionReceipt':'barcode-browser-attempt-1-exit.json','limits':['Credential-free real components/decoder in Vite with synthetic adapter; not authenticated production-backend or physical camera/keyboard evidence.','Report assertions and raw server log are separate evidence; test report passing does not imply the log has no decoder or terminal warnings.']}
with (out/'barcode-browser-verification.json').open('x') as f:json.dump(summary,f,indent=2);f.write('\n')
print('28/28 barcode cases passed, zero skipped/unexpected/flaky/report errors')
