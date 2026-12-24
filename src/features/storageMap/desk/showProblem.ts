/**
 * On a phone, the wrong input or the reason of a refusal can be out of sight.
 * It comes into view as soon as it is on the page, and with it what is around.
 */
export function showProblem(area: Element | null | undefined) {
  requestAnimationFrame(() => {
    const problem = area?.querySelector("[role=alert]");
    if (!problem) return;
    const page = problem.closest("[data-panel-body]")?.getBoundingClientRect();
    const { top, bottom, height } = problem.getBoundingClientRect();
    if (page && height && top >= page.top && bottom <= page.bottom) return;
    problem.scrollIntoView({ block: "center" });
  });
}
