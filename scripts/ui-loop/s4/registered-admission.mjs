// Root owns the single heavy slot from export through restore verification.
// This child never nests a heavy wrapper or takes/releases that lock itself.
import { execFileSync } from "node:child_process";
export const ROOT_CWDS = [
  "/Users/macbook/Development/industrial-sas-ui-loop",
  "/Users/macbook/.t3/worktrees/industrial-sas/ui-loop-coordinator-2026-11-06",
];

export function processIdentity(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1)
    throw Error("Invalid admitted PID");
  const result = execFileSync(
    "ps",
    ["-p", String(pid), "-o", "ppid=", "-o", "lstart="],
    { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" } },
  ).trim();
  const match = result.match(/^(\d+)\s+(.+)$/);
  if (!match) throw Error("Admitted process is not alive");
  return { pid, parentPid: Number(match[1]), startedAt: match[2] };
}

export function validateLockAdmission(
  admission,
  { ownerText, parentPid = process.ppid, readProcess = processIdentity },
) {
  if (
    admission?.mode !== "root-coordinator" ||
    !ROOT_CWDS.includes(admission.ownerCwd) ||
    !Number.isSafeInteger(admission.ownerPid) ||
    admission.ownerPid < 1 ||
    !Number.isSafeInteger(admission.controllerPid) ||
    admission.controllerPid < 1 ||
    !admission.ownerStartedAt ||
    !admission.controllerStartedAt ||
    ownerText.trim() !== `${admission.ownerPid} ${admission.ownerCwd}` ||
    parentPid !== admission.controllerPid
  )
    throw Error("Root coordinator lock admission does not match this child");
  const owner = readProcess(admission.ownerPid);
  const controller = readProcess(admission.controllerPid);
  if (
    owner.startedAt !== admission.ownerStartedAt ||
    controller.startedAt !== admission.controllerStartedAt ||
    (controller.pid !== owner.pid && controller.parentPid !== owner.pid)
  )
    throw Error("Root controller ancestry or process identity changed");
  return { owner, controller, mode: "root-coordinator" };
}
