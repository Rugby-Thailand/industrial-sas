import { moved, type MovedPage } from "@/lib/movedPage";
import { ROUTES } from "@/lib/navigation";

/** Leave is asked for with every other request; old links keep working. */
export default function Page(props: MovedPage) {
  return moved(props, (query) => {
    query.set("kind", "leave");
    return ROUTES.hrRequests;
  });
}
