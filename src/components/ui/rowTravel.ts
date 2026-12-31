import { useLayoutEffect, useRef, type MouseEvent } from "react";
import { mayMove, play } from "@/lib/browser/motion";

/** Where a name and its picture were on the screen when the page changed. */
interface Stand {
  /** The page that the row opens. */
  readonly href: string;
  readonly name: string;
  readonly at: number;
  readonly title: Drawn;
  readonly picture: Drawn | undefined;
}
interface Drawn {
  readonly rect: DOMRect;
  /** The height of its letters: a long name can take two lines. */
  readonly letters: number;
}

const PICTURE = '[data-sign],[data-slot="avatar"],img';
/** A page that takes longer than this opens without it. */
const LATE_MS = 850;

// For one navigation in this tab. The functions below read and change these;
// the React Compiler does not follow them through a hook.
let tapped: Stand | undefined;
let left: Stand | undefined;

const drawn = (element: Element): Drawn => ({
  rect: element.getBoundingClientRect(),
  letters: parseFloat(getComputedStyle(element).fontSize) || 1,
});
const isSeen = ({ rect }: Drawn) =>
  rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight;

function standOf(href: string, title: Element, around: Element | null) {
  const from = drawn(title);
  if (!isSeen(from)) return undefined;
  const picture = around?.querySelector(PICTURE);
  return {
    ...{ href, at: performance.now(), title: from },
    name: title.textContent,
    picture: picture ? drawn(picture) : undefined,
  };
}

function travel(from: Stand, title: Element, around: Element | null) {
  const move = (element: Element, before: Drawn) => {
    const now = drawn(element);
    if (!isSeen(now)) return;
    const [x, y] = [before.rect.x - now.rect.x, before.rect.y - now.rect.y];
    const scale =
      element === title
        ? before.letters / now.letters
        : before.rect.height / now.rect.height;
    play(
      element,
      [
        {
          transform: `translate(${x}px,${y}px) scale(${scale})`,
          transformOrigin: "top left",
        },
        { transform: "none", transformOrigin: "top left" },
      ],
      { duration: 300 },
    );
  };
  // The router takes a new page to its top after the effects of that page, but
  // still before anything is painted.
  queueMicrotask(() => {
    if (!title.isConnected) return;
    const picture = around?.querySelector(PICTURE);
    if (picture && from.picture) move(picture, from.picture);
    move(title, from.title);
  });
}

const fits = (stand: Stand, title: Element) =>
  // A page can say something else first, while its name is still loading.
  stand.name === title.textContent && performance.now() - stand.at < LATE_MS;

/** A row was tapped. The link is never held up. */
export function startRowTravel(event: MouseEvent<HTMLAnchorElement>) {
  tapped = undefined;
  const link = event.currentTarget;
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey ||
    link.target ||
    !mayMove()
  )
    return;
  const title = link.querySelector("[data-row-title]");
  if (title) tapped = standOf(link.href, title, link);
}

/** For the link of a row: the page behind it was left a moment ago. */
export function rowIsShown(link: HTMLAnchorElement | null) {
  if (!link || !left || left.href !== link.href) return;
  const title = link.querySelector("[data-row-title]");
  if (!title || !fits(left, title)) return;
  const from = left;
  left = undefined;
  travel(from, title, link);
}

function pageIsShown(title: Element) {
  if (!tapped || tapped.href !== location.href || !fits(tapped, title)) return;
  const from = tapped;
  tapped = undefined;
  travel(from, title, title.parentElement);
}
function pageIsLeft(title: Element, href: string) {
  left = mayMove() ? standOf(href, title, title.parentElement) : undefined;
}

/** For the heading of a page that a row can open. */
export function useRowArrival(title: string) {
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    if (heading.current) pageIsShown(heading.current);
  }, [title]);
  useLayoutEffect(() => {
    const target = heading.current;
    const { href } = location;
    return () => {
      if (target) pageIsLeft(target, href);
    };
  }, []);
  return heading;
}
