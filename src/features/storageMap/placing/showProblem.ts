/**
 * On a phone, the wrong input or the reason of a refusal can be out of sight.
 * It comes into view as soon as it is on the page.
 */
export function showProblem(area: Element | null | undefined) {
  requestAnimationFrame(() =>
    area?.querySelector("[role=alert]")?.scrollIntoView({ block: "center" }),
  );
}
