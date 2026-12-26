import { HrReviewScreen } from "@/features/hr/ReviewScreen";
import { RouteMessages } from "@/i18n/RouteMessages";
import { moved, type MovedPage } from "@/lib/movedPage";
import { movedReviewList } from "@/lib/navigation";

/** One day of one person. The list this address once was is on Team now. */
export default async function Page(props: MovedPage) {
  const { employee, date } = await props.searchParams;
  if (employee === undefined && date === undefined)
    return moved(props, movedReviewList);
  return (
    <RouteMessages hrWorkflow="review" params={props.params}>
      <HrReviewScreen />
    </RouteMessages>
  );
}
