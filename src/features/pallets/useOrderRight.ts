import { useGrantedPermissions } from "@/components/shell/search/useGrantedPermissions";

import { ORDER_PERMISSION_CODES } from "../../../convex/model/authorization/navigationPermissions";

/**
 * Whether this person has a part in customers' orders. Only they are offered to
 * leave a job without a day, so nothing new shows before the sales roles are
 * given. False while the rights load. A job that has no day already shows that
 * to everybody, whatever this says.
 */
export function useOrderRight(): boolean {
  const granted = useGrantedPermissions();
  return ORDER_PERMISSION_CODES.some((code) => granted.includes(code));
}
