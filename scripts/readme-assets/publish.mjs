// Publishes the five README clips in output/readme/final to the orphan
// `readme-media` branch as one commit, replacing the previous one. The clips
// never enter main's history; a default clone still fetches this branch
// (about 9 MB). The README links to
// https://github.com/<owner>/<repo>/raw/readme-media/<file>.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BRANCH = "readme-media";
const CLIPS = ["tour", "storage", "goods", "scan", "hr"].map(
  (n) => `${n}.webp`,
);
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const source = join(ROOT, "output/readme/final");
const missing = CLIPS.filter((f) => !existsSync(join(source, f)));
if (missing.length)
  throw new Error(
    `Refusing to publish: ${missing.join(", ")} missing from ${source}. Run pnpm readme:capture first.`,
  );
const review = join(ROOT, "output/readme/review.png");
const newest = Math.max(...CLIPS.map((f) => statSync(join(source, f)).mtimeMs));
if (!existsSync(review) || statSync(review).mtimeMs < newest)
  throw new Error(
    "Refusing to publish: output/readme/review.png is missing or older than the clips. Run pnpm readme:capture --encode-only and check it first.",
  );

const git = (args, cwd = ROOT) =>
  execFileSync("git", args, { cwd, stdio: "inherit" });
const dir = mkdtempSync(join(tmpdir(), "readme-media-"));
let added = false;
let branched = false;
try {
  git(["worktree", "add", "--detach", dir]);
  added = true;
  git(["checkout", "--orphan", `${BRANCH}-publish`], dir);
  branched = true;
  // Empty the tree (this also removes the repo hooks config from the media commit).
  git(["rm", "-rfq", "."], dir);
  for (const f of CLIPS) cpSync(join(source, f), join(dir, f));
  writeFileSync(
    join(dir, "README.md"),
    "Media for the main README, recorded by `scripts/readme-assets`. Replaced on every publish.\n",
  );
  git(["add", "README.md", ...CLIPS], dir);
  git(["commit", "-qm", "Publish README media"], dir);
  git(["push", "--force", "origin", `HEAD:refs/heads/${BRANCH}`], dir);
} finally {
  try {
    if (added) git(["worktree", "remove", "--force", dir]);
    if (branched)
      execFileSync("git", ["branch", "-D", `${BRANCH}-publish`], {
        cwd: ROOT,
        stdio: "ignore",
      });
  } catch {
    // Cleanup is best effort; the real error, if any, is already thrown.
  }
  rmSync(dir, { recursive: true, force: true });
}
console.log(`Published ${CLIPS.length} clips to ${BRANCH}`);
