from pathlib import Path
import hashlib,json,re,shutil,subprocess
out=Path('output/ui-loop/s2/loop-11').resolve()
def sha(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
source=subprocess.check_output(['git','rev-parse','HEAD'],text=True).strip()
assert source==json.loads((out/'source-ready.json').read_text())['sourceCommit']
capture=json.loads((out/'capture-current-source-verification.json').read_text())
assert capture['sourceCommit']==source and capture['captures']==70 and capture['issues']==0
assert json.loads((out/'observer-v5-tests-attempt-1.json').read_text())['exitCode']==0
assert 'Ran 40 tests' in (out/'observer-v5-tests-attempt-1.log').read_text()
root=json.loads((out/'runtime-independent-verification.json').read_text())
assert root['passed'] is True and root['compaction']['recursiveReversalEqual'] is True and root['enrichment']['recursiveReversalToGeneratedEqual'] is True
assert root['sourceCommit']==source
rootBindings={item['path']:item for item in root['bindings']}
for name in ['runtime-qa.json','runtime-qa-compact.json','runtime-qa-generated.json']:
 assert rootBindings[str(out/name)]['sha256']==sha(out/name) and rootBindings[str(out/name)]['bytes']==(out/name).stat().st_size
runtime=json.loads((out/'runtime-qa.json').read_text())
assert runtime['browser']['checks'] and all(x['pass'] for x in runtime['browser']['checks'])
barcode=json.loads((out/'barcode-browser-verification.json').read_text())
assert barcode['allCasesPassed'] is True and barcode['sourceCommit']==source
assert json.loads((out/'barcode-browser-attempt-2-exit.json').read_text())['exitCode']==0
assert not list(out.glob('prompt-*-g*.md')),'Refuse to replace existing frozen prompts'
assert json.loads((out/'runtime-compaction-verification.json').read_text())['companionSha256']==sha(out/'runtime-qa-compact.json')
frozen=out/'frozen-inputs'
assert {p.name for p in frozen.iterdir()}=={'audit-kiro.mjs'}, 'Only approved prepared Kiro runner may preexist'
assert sha(frozen/'audit-kiro.mjs')=='790b9e061f27d213b3730758f4b44c1a4cd19ac6dde0c2267c93f5e708042850'
docs=['PRODUCT.md','docs/plans/design-system.md','docs/plans/ui-improvement-loop-2026-11-04/rubric.md','docs/plans/ui-improvement-loop-2026-11-04/decisions.md','docs/research/ui-competitive-benchmark-2026-11-04.md','scripts/ui-loop/audit.schema.json']
required=[]
for sourcepath in docs:
 target=frozen/Path(sourcepath).name;shutil.copyfile(sourcepath,target);required.append((target,sourcepath))
for name in ['runtime-qa-compact.json','runtime-compaction-verification.json','runtime-enrichment-verification.json','runtime-independent-verification.json','barcode-browser-verification.json','barcode-browser-attempt-1-exit.json','barcode-browser-attempt-2-exit.json','footer-runtime-root-result.json']:required.append((out/name,name))
for model in ['sol','opus']:
 subprocess.run(['node','scripts/ui-loop/audit.mjs','--stage','2','--loop','11','--auditor',model,'--prompt-only'],check=True)
header='''## Mandatory frozen input manifest

This manifest is neutral evidence provenance. It supplies no prior scores, findings or implementer intent.

If consulting additional application source, constrain searches to src/ and messages/. Do not run repository-wide searches or search audit/output/ledger/history directories. Read the exact listed evidence/document paths directly. Do not enumerate output/audit directories or use wildcard file paths there, even for hashing, file sizes or accessibility counts. Hash or inspect only exact listed evidence paths. Do not inspect other audit reports, including reports from this loop. A search result can expose disallowed material even without opening its file; disclose any accidental exposure. This restriction does not change the scoring rubric.

Read each listed document in full and inspect every listed PNG directly as image pixels. The benchmark excerpt in the original prompt does not replace the full benchmark. Read full PRODUCT.md and design-system.md, not only excerpts. The complete compact runtime includes all caller cases and every browser check and historyTrace event; a projection or truncated tool output is not a full read. Use bounded reads as needed and report any unread portion honestly. Do not create derivatives, crops, scripts or temporary files. The only permitted write is your assigned raw audit JSON.

In the schema's existing notes string, explicitly attest for EACH listed input: exact path, read or unread (partial counts as partial, not read), method and any limitation. Never infer reading from availability or a filename. If any required input cannot be read, report that honestly; do not imply complete gate evidence. Preserve the supplied rubric and dimensions without adding a new scoring rule.

The original runtime report is optional because its sole oversized title expansion has a verified compact companion. Disclose whether the original was read; reading the companion must not be described as reading the original. The equality receipt and compactEvidence record the exact replacement and original hash.

'''
for prompt in sorted(out.glob('prompt-sol-g*.md')):
 group=re.search(r'g(\d+)\.md$',prompt.name)[1]
 peer=out/f'prompt-opus-g{group}.md';assert prompt.read_bytes()==peer.read_bytes()
 images=[Path(p) for p in re.findall(r'^\d+\. (.+\.png)$',prompt.read_text(),re.M)]
 footerNames=[]
 for screen,kind in [('scan-ticket-dirty-guard','intake-guard'),('scan-editor-dirty-guard','correction-guard'),('scan-records-delete-confirm','record-delete')]:
  if any(image.name.startswith(screen+'__') for image in images):
   footerNames.extend(sorted(out.glob('runtime-a1-footer-'+kind+'-*.png')))
 photoNames=[]
 if any(image.name.startswith('scan-ticket-photo__') for image in images):
  photoNames=sorted(out.glob('runtime-a1-photo-reach-*-*.png'))
  assert len(photoNames)==4, 'Require both locales before/after retaining photo'
 packageNames=[]
 if any(image.name.startswith(('package-scan-camera-accepted__','package-scan-camera-error__')) for image in images):
  packageNames=sorted(out.glob('runtime-a1-package-feedback-*.png'));assert len(packageNames)==2
 supplementalNames=[]
 supplemental=Path('output/ui-loop/s2/footer-runtime-loop-11').resolve()
 if any(image.name.startswith('scan-record-editor__') for image in images):supplementalNames.extend(supplemental/f'editor-{locale}-{width}.png' for locale in ['th','en'] for width in [390,1440])
 if any(image.name.startswith('package-scan-review__') for image in images):supplementalNames.extend(supplemental/f'review-{locale}-{width}.png' for locale in ['th','en'] for width in [390,1440])
 entries=required+[(p,'actual current-source supplemental caller footer PNG pixels; full raw trace in runtime companion, synthetic local checkbox only and no Save/Confirm') for p in supplementalNames]+[(p,'actual PNG pixels') for p in images]+[(p,'actual current caller footer PNG pixels; exact Tab/rect traces in full runtime companion') for p in footerNames]+[(p,'actual phone shutter/read/retained-photo viewport pixels; exact rectangles in full runtime companion') for p in photoNames]+[(p,'actual retained accepted/rejected package feedback and footer; exact runtime traces in companion') for p in packageNames]
 body=header+f'Frozen application source: {source}; production build: {Path(".next-build/BUILD_ID").read_text().strip()}.\n\nOptional original: {out/"runtime-qa.json"} (SHA-256 {sha(out/"runtime-qa.json")})\n\n'
 body+='| Required input (full document or actual pixels) | SHA-256 | Kind/source |\n| --- | --- | --- |\n'
 body+=''.join(f'| `{p}` | `{sha(p)}` | {kind} |\n' for p,kind in entries)
 body+='\nRelevant source and accessibility snapshots remain available at the exact paths in the original prompt; use them to confirm concrete findings, and disclose which were inspected. No other auditor outputs, ledger, changes notes or prior scores may be read.\n'
 (out/f'mandatory-inputs-g{group}.md').write_text(body)
runners=['scripts/ui-loop/stage2/audit-sol.mjs','output/ui-loop/s2/loop-11/frozen-inputs/audit-kiro.mjs','scripts/ui-loop/stage2/audit-kiro-phase.py','scripts/ui-loop/audit.mjs','scripts/ui-loop/audit.schema.json']
for f in runners:
 if Path(f).resolve()!=(frozen/Path(f).name).resolve():shutil.copyfile(f,frozen/Path(f).name)
receipt={'sourceCommit':source,'allGroupsReceiveFullManifest':True,'promptsFromFrozenSharedHarness':True,'noPriorScoresOrFindings':True,'runnerHashes':{f:sha(f) for f in runners},'frozenInputs':{str(p.relative_to(out)):sha(p) for p in frozen.iterdir()},'promptsAndManifests':{p.name:sha(p) for p in out.glob('*.md') if p.name.startswith(('prompt-','mandatory-inputs-'))}}
(out/'blind-input-binding.json').write_text(json.dumps(receipt,indent=2)+'\n')
subprocess.run(['node','scripts/ui-loop/stage2/provenance.mjs','11'],check=True)
provenance=json.loads((out/'provenance.json').read_text());ready=json.loads((out/'source-ready.json').read_text());assert provenance['productionSourceSha256']==ready['sourceSha256'];assert provenance['productionDiff']==[]
print('Frozen same-source inputs ready; no audits started')
