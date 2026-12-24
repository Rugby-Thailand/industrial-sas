/**
 * On a phone, the wrong input or the reason of a refusal can be out of sight.
 * It comes into view as soon as it is on the page, and with it what is around.
 * Only the page moves: `scrollIntoView` would push the whole app up as well.
 */
export function showProblem(area: Element | null | undefined) {
  requestAnimationFrame(() => {
    const problem = area?.querySelector("[role=alert]");
    const page = problem?.closest("[data-panel-body]");
    // Outside the part that scrolls, such as in the foot, it is in sight.
    if (!problem || !page) return;
    const seen = page.getBoundingClientRect();
    const { top, bottom, height } = problem.getBoundingClientRect();
    if (height === 0 || (top >= seen.top && bottom <= seen.bottom)) return;
    page.scrollTop +=
      height > seen.height
        ? top - seen.top
        : (top + bottom - seen.top - seen.bottom) / 2;
  });
}
