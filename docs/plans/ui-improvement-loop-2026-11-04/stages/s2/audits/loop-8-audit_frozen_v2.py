"""Read-only equality check; never rewrites the original freeze receipt."""
from pathlib import Path
import hashlib
import json
import subprocess


def verify_frozen(root, out, git_output=None):
    root, out = Path(root), Path(out)
    if git_output is None:
        def git_output(args):
            return subprocess.check_output(["git", *args], cwd=root, text=True)
    sha = lambda p: hashlib.sha256(Path(p).read_bytes()).hexdigest()
    provenance = json.loads((out / "provenance.json").read_text())
    binding = json.loads((out / "blind-input-binding.json").read_text())
    head = git_output(["rev-parse", "HEAD"]).strip()
    if head != provenance["sourceCommit"] or head != binding["sourceCommit"]:
        raise RuntimeError("Frozen source commit differs")
    scopes = ["src", "messages", "convex", "package.json", "pnpm-lock.yaml", "next.config.ts"]
    files = git_output(["ls-files", *scopes]).strip().splitlines()
    fingerprint = hashlib.sha256()
    for file in files:
        fingerprint.update((file + "\0" + sha(root / file) + "\n").encode())
    if fingerprint.hexdigest() != provenance["productionSourceSha256"]:
        raise RuntimeError("Frozen production fingerprint differs")
    if git_output(["diff", "--name-only", "HEAD", "--", *scopes]).strip():
        raise RuntimeError("Production working tree differs")
    counts = {}
    for name, items, base in [
        ("artifacts", provenance["artifacts"], out),
        ("harness", provenance["harnessSha256"], root),
        ("runnerHashes", binding["runnerHashes"], root),
        ("frozenInputs", binding["frozenInputs"], out),
        ("promptsAndManifests", binding["promptsAndManifests"], out),
    ]:
        changed = [file for file, expected in items.items() if sha(base / file) != expected]
        if changed:
            raise RuntimeError(f"Frozen {name} differs: {changed}")
        counts[name] = len(items)
    return {"sourceCommit": head, "sourceSha256": fingerprint.hexdigest(),
            "sourceFiles": len(files), "counts": counts, "allBytesEqual": True,
            "writesPerformed": False}
