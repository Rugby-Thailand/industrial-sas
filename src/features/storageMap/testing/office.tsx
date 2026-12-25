/**
 * The building of the tests in `placing/` with the pages of `office/` beside
 * it: the real desk and address, and a server that answers what a test says.
 */
// First: it puts the stand-ins in place that everything below meets.
import {
  DeskProbe,
  now,
  openDesk,
  query as answerQuery,
  type World,
} from "./placing";
import { act } from "@testing-library/react";
import { CODE } from "../../../../convex/model/authorization/featureRegistry";
import { useDesk } from "../desk/DeskContext";
import { DESK_PAGES, readPage, type OfficePage } from "../desk/pages";
import { OfficePages } from "../office/OfficePages";

export { command, now, refusal, setUpPlacing } from "./placing";

/** Answers a query, but not one that was not asked. */
export const query: typeof answerQuery = (reference, answer) =>
  answerQuery(reference, (args: unknown) =>
    args === "skip" ? undefined : answer(args as Parameters<typeof answer>[0]),
  );

/** Everything the pages of the office ask for. */
export const OFFICE_RIGHTS: readonly string[] = [
  ...Object.values(CODE.stock),
  CODE.buildingLayouts.update,
  CODE.accessAdministration.read,
];
export const answered = (value: unknown) => ({
  ok: true,
  requestId: "r1",
  value,
});

function OfficePanel() {
  const { page } = useDesk();
  return (
    <>
      <DeskProbe />
      {(DESK_PAGES.office as readonly string[]).includes(page.at) ? (
        <OfficePages
          key={`${page.at}/${page.id ?? ""}`}
          page={{ ...page, at: page.at as OfficePage }}
        />
      ) : null}
    </>
  );
}

/** Opens a page such as "at=entry&id=h1", with To do before it. */
export function openOffice(
  address: string,
  {
    world = {},
    locale = "en",
    grants = OFFICE_RIGHTS,
    building,
  }: {
    readonly world?: World;
    readonly locale?: "en" | "th";
    readonly grants?: readonly string[];
    readonly building?: string;
  } = {},
) {
  const view = openDesk(<OfficePanel />, world, {
    locale,
    grants,
    search: building ? `?building=${building}` : "",
  });
  act(() => {
    now.desk().open(readPage(new URLSearchParams(address)));
  });
  return view;
}
