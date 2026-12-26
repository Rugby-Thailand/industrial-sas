import { moved, type MovedPage } from "@/lib/movedPage";
import { ROUTES } from "@/lib/navigation";

/** Leave waits with every other decision; old links keep working. */
export default function Page(props: MovedPage) {
  return moved(props, () => ROUTES.hrApprovals);
}
