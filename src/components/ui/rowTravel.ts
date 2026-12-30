import { useLayoutEffect, useRef, type MouseEvent } from "react";

// Keep geometry only, for one same-tab navigation. Never delay the link.
let opening:
  | { href: string; at: number; title: DOMRect; picture?: DOMRect | undefined }
  | undefined;
export function startRowTravel(event: MouseEvent<HTMLAnchorElement>) {
  opening = undefined;
  const link = event.currentTarget;
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    link.target ||
    !window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches
  )
    return;
  const title = link.querySelector("[data-row-title]");
  if (!title) return;
  opening = {
    href: link.href,
    at: performance.now(),
    title: title.getBoundingClientRect(),
    picture: link
      .querySelector('[data-sign],[data-slot="avatar"],img')
      ?.getBoundingClientRect(),
  };
}
export function useRowArrival(title: string) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const target = heading.current;
    const source = opening;
    if (!target || !source || source.href !== location.href) return;
    opening = undefined;
    if (
      performance.now() - source.at > 850 ||
      !window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches
    )
      return;
    function arrive(element: Element, from: DOMRect) {
      const to = element.getBoundingClientRect();
      if (!to.height || !from.height || !element.animate) return;
      const x = from.x - to.x,
        y = from.y - to.y;
      const start = `translate(${x}px,${y}px) scale(${Math.max(0.65, Math.min(1, from.height / to.height))})`;
      element.animate(
        [
          { transform: start, opacity: 0.55, transformOrigin: "top left" },
          { transform: "none", opacity: 1, transformOrigin: "top left" },
        ],
        { duration: 290, easing: "cubic-bezier(.2,.72,.24,1)" },
      );
    }
    arrive(target, source.title);
    const picture = target.parentElement?.querySelector(
      '[data-sign],[data-slot="avatar"],img',
    );
    if (picture && source.picture) arrive(picture, source.picture);
  }, [title]);
  return heading;
}
