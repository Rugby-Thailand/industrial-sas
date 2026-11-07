from pathlib import Path
import json,hashlib,datetime
p=Path('output/ui-loop/s2/loop-7')
raw=json.loads((p/'raw-triage-index.json').read_text())
scores=json.loads((p/'score-phase-receipt.json').read_text())['results']
groups=[
('Phone photo capture and review',[11,58,59],'Keep the existing camera, shutter, retained-photo strip and AI read action reachable together at phone size. Compact and reorder owned presentation; preserve capture bytes, AI model, callbacks, lifecycle and selected-photo identity. Verify actual shutter/read rectangles in TH/light and EN/dark.'),
('Intake review density and clear missing fields',[1,2,28,30,31,32,34,35,56],'Compact existing acquisition controls and location disclosure, keep labeled mode/close actions and 48px targets, clarify existing blocked-field feedback without changing readiness or validation. Fix duplicate English punctuation and Thai wrapping without changing recorded facts.'),
('Records hierarchy and location paths',[4,5,37,38,40],'Reduce owned header/toolbar/row spacing while preserving 48px controls, filters, selection and pagination. Align the actual building/floor/zone path in its existing hierarchy. Preserve the storage disclaimer meaning and domain term ใบ Job.'),
('Existing camera and image-review guidance',[17,21,23,24,25,26],'Improve existing guidance, location-list density and review-action hierarchy. No invented candidate/hold-still state or pre-accept lookup. Investigate showing already-loaded matching location context through a compatible optional presentation seam only; coordinate shared camera callers and rerun DestinationScanner.'),
('Package form and existing action hierarchy',[46,47,50,51],'Align scan/manual action placement, Thai title meaning and existing remove/disabled-control presentation using caller-owned classes only. Preserve sameSize, fullness increments/reset, order, resolver, assignment, validation and all handlers. No shared primitive changes.'),
('Stable package scanner feedback',[8,53,54,74,76],'Emphasize existing Done scanning, move current scan-order instruction above technical acquisition notes, and stabilize phone controls between accepted/rejected feedback. Keep accepted count/latest identity and op.error visible inside the dialog, with existing status/alert semantics, draft retention and Back/Close/Done behavior.'),
('Crop state and action hierarchy',[12,60,61],'Make the active crop control visibly selected and accurately labeled; emphasize Read selected area and use existing disclosure for secondary options where compatible. Preserve crop geometry, cancellation, file constraints, decoder and AI fallback behavior.'),
('Saved announcement and correction clarity',[41,62,64],'Announce the existing saved count and location together. Clarify Thai correction-scope grammar without changing facts, and label existing original-location/time metadata. Preserve visible focus, editor fields, validation and pending/closure behavior.')]
selected={i:n+1 for n,(_,ids,_) in enumerate(groups) for i in ids}
exceptions={
6:('behavior proposal outside scope','In-place reordering changes the accepted order/draft lifecycle; no new reorder action.'),
14:('optional behavior deferred','Keyboard-free quantity controls are not required for this screen score (9). Prior optional arithmetic produced a real 1.1 minus1 defect and was removed. Keep restored blank/zero/decimal semantics; do not invent defaults or step rules to chase this finding.'),
18:('minor shared/caller alignment deferred','Inspect caller extension points before any change; do not edit shared BuildingFilter or primitives for a P3.'),
19:('minor wrapping deferred','Example is inside a seeded zone name. Do not rewrite stored names or shared floor labels; preserve raw finding and D8 context.'),
33:('duplicate information proposal deferred','Full code values remain in ticket fields. Prior loop removed repeated completed values to reduce clutter; improve field visibility first rather than restoring redundant lines.'),
36:('behavior proposal outside scope','Duplicate indication/filter semantics require product/backend policy; repeated identities may represent physical units.'),
39:('unsupported glyph diagnosis retained','The record code already uses slashed-zero; auditor could not confirm glyph detail at rendered resolution. No global font/token change or claim that adding an existing class fixes it.'),
43:('minor source consistency deferred','Missing class is a concrete source difference, but the auditor could not confirm glyph rendering. Keep raw P3 and avoid claiming a measured ambiguity fix.'),
45:('unapproved factual explanation rejected','Suggested Use one size for the whole stack could imply geometric behavior. sameSize is preserved exactly; no invented consequence or storage-reservation meaning.'),
49:('behavior proposal outside scope','Changing fullness step1 to10 or adding presets changes input behavior. Keep existing values, validation and increments.'),
52:('requires scroll-end verification','A static viewport intersection with a sticky bar is not proof the last item is unreachable. Verify actual scroll-end clearance before any padding change; no blind layout fix.'),
63:('visible focus retained','Do not remove the heading focus indication solely for this P3. Preserve the verified focus target and keyboard orientation.'),
66:('root-owned shared presentation deferred','Connection banner belongs to shared shell; Stage2 does not change its inset.'),
68:('behavior proposal outside scope','Physical-placement attestation is an existing assignment prerequisite. Do not remove or conditionally bypass it.'),
70:('approved contextual copy retained','Root approved the exact counted draft copy and no-save title. Proposed unconditional unsaved/server-state assurance may be false after earlier writes; no shared title or unapproved copy change.'),
72:('approved contextual copy retained','Root explicitly rejected unconditional saved-record assurance and approved this exact correction wording. Preserve it; ticket identity and stronger server-state claims need separate product disposition.')}
findings=[]
for item in raw:
 i=item['rawIndex'];f=dict(item)
 if item['type']=='coverage':
  status='open evidence limitation';reason='Retain coverage honestly. Existing caller/browser evidence is not a missing-state pixel or physical-device pass. Actual package assignment needs the root OPEN window; no new live deletion solely for appearance.'
  if i==29:status='covered by other current groups';reason='Current group2 independently audits populated incomplete/complete/blocked intake; preserve this group-local note without treating the stage as missing those states.'
  if i in (48,55):status='partly covered by other current groups';reason='Current group6 independently audits accepted/rejected package feedback. Hardware-dependent prompts and other unrendered states remain unverified; no invented signals.'
 elif i in exceptions:status,reason=exceptions[i]
 elif i in selected:
  status='selected owned presentation investigation';reason=groups[selected[i]-1][2]
  if i==21:reason+=' The dynamic candidate/hold-still/processing part is a behavior proposal, not an available decoder signal.'
  if i==25:reason+=' Do not call the resolver before acceptance or label a loaded-row preview verified; existing validation remains on acceptance.'
 else:raise AssertionError(('untriaged',i,item['title']))
 f.update(triageStatus=status,reason=reason)
 if i in selected:f['group']=selected[i]
 findings.append(f)
assert len(findings)==77 and len({f['id'] for f in findings})==77
scored={f['id']:f for a in ['sol','opus'] for s in json.loads((p/f'audit-{a}.json').read_text())['screens'] for f in s['findings']}
for f in findings:
 assert all(scored[f['id']][key]==f[key] for key in ['severity','type','title','evidence','fix','benchmark'])
groupdata=[{'group':n+1,'name':name,'rawIndices':ids,'findingIds':[raw[i]['id'] for i in ids],'scope':scope,'status':'selected investigation; not yet implemented or verified'} for n,(name,ids,scope) in enumerate(groups)]
triage={'sourceCommit':'2be7caa436e6ca54fb982f6c48f505fae6d6624f','preparedAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'rawFindingsUnchanged':True,'scores':scores,'groups':groupdata,'findings':findings,'gatePassed':False,'priority':'Both auditors identify the phone photo shutter below the fold; Sol rates it P1. Direct original PNG inspection confirms it is outside the captured viewport.','protocol':'All successful groups attest full mandatory reads; per-group access receipts and protocol-assessment.json preserve independent-verification limits. Original failed Sol g1 remains failed; approved retry succeeded.','remainingRequired':'Real package assignment pending/completion remains CLOSED and unexecuted. No score inheritance or unsupported behavior change.'}
with (p/'triage.json').open('x') as f:json.dump(triage,f,ensure_ascii=False,indent=2);f.write('\n')
views=['scan-ticket-photo__en-mobile-dark.png','scan-ticket-incomplete__th-mobile-light.png','package-scan-camera-accepted__th-mobile-light.png','package-scan-camera-error__th-mobile-light.png']
receipt={'method':'Direct view_image of original PNGs; no edits, crops, mocks or DOM measurements.','files':{n:hashlib.sha256((p/n).read_bytes()).hexdigest() for n in views},'observations':['EN photo: selected-photo/read controls are visible, but camera continues below viewport and shutter is absent from frame.','TH incomplete: acquisition/context stack precedes the missing input, which meets the sticky footer at the lower edge.','Package accepted and rejected: accepted identity/count remains visible with the error; bottom anchoring visibly shifts preceding controls upward when the error is inserted. Numeric shift has not been measured here.'],'sourceCommit':triage['sourceCommit']}
with (p/'paired-triage-pixel-observations.json').open('x') as f:json.dump(receipt,f,ensure_ascii=False,indent=2);f.write('\n')
print('Triaged all77 unchanged findings into8 owned investigation groups and explicit exceptions/coverage.')
