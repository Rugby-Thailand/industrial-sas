import { moved, type MovedPage } from "@/lib/movedPage";
import { ROUTES } from "@/lib/navigation";

/** Today no longer has shortcuts to choose; old links open Today. */
export default function Page(props: MovedPage) {
  return moved(props, () => ROUTES.hrToday);
}
