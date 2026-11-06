// A user-style text enlargement, not zoom: root rem geometry stays unchanged.
// Capture every computed size before writing any override to avoid inherited 4x.
export async function enlargeFocusText(page) {
  return page.evaluate(async () => {
    if (innerWidth !== 320 || document.querySelector("[data-s3-text-scale]"))
      throw Error("Text enlargement requires a fresh 320px document");
    const rootFontBefore = getComputedStyle(document.documentElement).fontSize;
    const candidates = [...document.body.querySelectorAll("*")].filter(
      (el) =>
        el instanceof HTMLElement &&
        !["SCRIPT", "STYLE", "NOSCRIPT"].includes(el.tagName) &&
        (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) ||
          [...el.childNodes].some(
            (n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim(),
          )),
    );
    const snapshots = candidates.map((el) => ({
      el,
      size: parseFloat(getComputedStyle(el).fontSize),
      transitionProperty: getComputedStyle(el).transitionProperty,
      transitionDuration: getComputedStyle(el).transitionDuration,
    }));
    for (const { el, size } of snapshots) {
      el.dataset.s3TextScale = "200";
      el.style.setProperty("font-size", `${size * 2}px`, "important");
    }
    // globals.css reduced-motion assigns 0.01ms transition duration even to
    // default transition-property:all. Wait for rendering, without overriding it.
    for (let frame = 0; frame < 2; frame++)
      await new Promise(requestAnimationFrame);
    const samples = snapshots.map(
      ({ el, size, transitionProperty, transitionDuration }) => ({
        tag: el.tagName.toLowerCase(),
        before: size,
        transitionProperty,
        transitionDuration,
        after: parseFloat(getComputedStyle(el).fontSize),
      }),
    );
    const rootFontAfter = getComputedStyle(document.documentElement).fontSize;
    return {
      kind: "200% computed text size; no browser zoom or physical keyboard claim",
      factor: 2,
      viewportWidth: innerWidth,
      rootFontBefore,
      rootFontAfter,
      count: samples.length,
      allDoubled:
        samples.length > 0 &&
        samples.every((s) => Math.abs(s.after - s.before * 2) < 0.01),
      samples,
      propertiesWritten: ["font-size"],
      settlement: "two animation frames; production transitions retained",
    };
  });
}
