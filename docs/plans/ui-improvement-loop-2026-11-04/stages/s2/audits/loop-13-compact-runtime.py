from pathlib import Path
import copy,hashlib,json
out=Path('output/ui-loop/s2/loop-13');original=out/'runtime-qa.json';raw=original.read_bytes();data=json.loads(raw)
assert data.get('browser',{}).get('checks'), 'Require completed current-source runtime evidence first'
compact=copy.deepcopy(data)
indices=[i for i,r in enumerate(data['callerCases']) if len(r['case'])>10000]
assert len(indices)==1,indices
index=indices[0];r=compact['callerCases'][index]
assert r['file']=='src/features/finishedGoods/jobScan/prepareJobTicketPhoto.test.tsx'
title='rejects failed JPEG encoding instead of renaming or uploading invalid bytes (%s)'
lines=Path(r['file']).read_text().splitlines();assert title in lines[117]
r.update(case=title,literalSource=r['file']+':118',parameterExpansionOmitted=True,originalTitleSha256=hashlib.sha256(data['callerCases'][index]['case'].encode()).hexdigest())
compact['compactEvidence']={'original':'runtime-qa.json','sha256':hashlib.sha256(raw).hexdigest(),'omissions':'One enormous rendered Blob parameter is replaced by the exact literal source title. All statuses, counts, browser checks/traces, commands and limits are retained.','callerCaseIndices':indices,'originalPreserved':True}
def exact_ordered_equal(a,b):
 assert type(a) is type(b), 'Type changed'
 if isinstance(a,dict):
  assert list(a)==list(b), 'Key order changed'
  for key in a:exact_ordered_equal(a[key],b[key])
 elif isinstance(a,list):
  assert len(a)==len(b), 'Array length changed'
  for left,right in zip(a,b):exact_ordered_equal(left,right)
 else:assert a==b, 'Value changed'
verify=copy.deepcopy(compact);verify.pop('compactEvidence');verify['callerCases'][index]=data['callerCases'][index];exact_ordered_equal(verify,data)
companion=out/'runtime-qa-compact.json';companion.open('x').write(json.dumps(compact,indent=0,ensure_ascii=False)+'\n');assert original.read_bytes()==raw
roundtrip=json.loads(companion.read_text());exact_ordered_equal(roundtrip,compact)
receipt={'serialization':{'indent':0,'ensure_ascii':False,'sort_keys':False,'newlineBoundaries':True},'typeSensitiveKeyAndArrayOrderVerified':True,'original':str(original),'originalSha256':hashlib.sha256(raw).hexdigest(),'originalBytes':len(raw),'companion':str(companion),'companionSha256':hashlib.sha256(companion.read_bytes()).hexdigest(),'companionBytes':companion.stat().st_size,'replacedCallerCaseIndices':indices,'recursiveEqualityAfterExactAllowedReversal':True,'originalBytesUnchanged':True,'literalSourceVerified':r['literalSource']}
(out/'runtime-compaction-verification.json').open('x').write(json.dumps(receipt,indent=2)+'\n');print(json.dumps(receipt,indent=2))
