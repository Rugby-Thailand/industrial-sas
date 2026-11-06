// Compatibility operation only. No generic capture budget or navigation reset.
// HTTP redirects do not execute init scripts and cannot admit another document.
export function createCompatibilityDocuments(base, accounting) {
  const origin = new URL(base).origin;
  const plan = Object.freeze(["/th/sign-in", "/th/finished-goods"]);
  let ownedPage;
  const records = [];
  let current;
  const live = (record) => {
    if (
      !record ||
      record !== current ||
      record.used ||
      !ownedPage ||
      ownedPage.isClosed() ||
      record.frame !== ownedPage.mainFrame() ||
      accounting.state.refusals.length ||
      accounting.state.uncertainties.length ||
      accounting.state.transportsClosed
    )
      return false;
    const url = new URL(record.frame.url());
    return (
      url.origin === origin &&
      url.pathname === record.path &&
      !url.username &&
      !url.password
    );
  };
  const admit = ({ page, frame }, token, initial) => {
    // Blank documents, popups and subframes do not consume this main-page plan.
    if (
      page !== ownedPage ||
      frame !== page.mainFrame() ||
      frame.url() === "about:blank"
    )
      return false;
    const url = new URL(frame.url());
    current = undefined; // A new document cannot inherit the previous allowance.
    if (
      initial?.origin !== url.origin ||
      initial?.pathname !== url.pathname ||
      typeof token !== "string" ||
      !/^[0-9a-f-]{36}$/.test(token) ||
      records.some((r) => r.token === token) ||
      records.length >= plan.length ||
      url.origin !== origin ||
      url.pathname !== plan[records.length] ||
      url.username ||
      url.password ||
      accounting.state.refusals.length ||
      accounting.state.uncertainties.length ||
      accounting.state.transportsClosed
    ) {
      accounting.refuse("Unplanned compatibility document");
      return false;
    }
    current = { frame, token, path: plan[records.length], used: false };
    records.push(current);
    return true;
  };
  const identity = (frame) =>
    frame.evaluate(async () => {
      const admitted = await globalThis.__s3DocumentReady;
      return admitted === true ? globalThis.__s3DocumentToken : undefined;
    });
  const captures = new WeakMap();
  return {
    own(page) {
      if (ownedPage) throw Error("Compatibility page already owned");
      ownedPage = page;
    },
    async install(context) {
      await context.exposeBinding("__s3AdmitDocument", admit);
      await context.addInitScript(() => {
        // getRandomValues also exists in initial blank/non-secure frames.
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        const hex = Array.from(bytes, (byte) =>
          byte.toString(16).padStart(2, "0"),
        ).join("");
        const token = [
          hex.slice(0, 8),
          hex.slice(8, 12),
          hex.slice(12, 16),
          hex.slice(16, 20),
          hex.slice(20),
        ].join("-");
        Object.defineProperty(globalThis, "__s3DocumentToken", {
          value: token,
        });
        Object.defineProperty(globalThis, "__s3DocumentReady", {
          value: globalThis
            .__s3AdmitDocument(token, {
              origin: location.origin,
              pathname: location.pathname,
            })
            .catch(() => false),
        });
      });
    },
    async capture(request) {
      try {
        const frame = request.frame();
        if (!ownedPage || frame !== ownedPage.mainFrame()) return undefined;
        const token = await identity(frame);
        const record = current;
        if (!live(record) || token !== record.token) return undefined;
        const capability = Object.freeze({ available: () => live(record) });
        captures.set(capability, record);
        return capability;
      } catch {
        return undefined;
      }
    },
    async verify(capability) {
      const record = capability && captures.get(capability);
      if (!live(record)) return false;
      try {
        return (await identity(record.frame)) === record.token && live(record);
      } catch {
        return false;
      }
    },
    consume(capability) {
      const record = capability && captures.get(capability);
      if (!live(record)) throw Error("Touch document no longer available");
      record.used = true;
    },
    summary: () => ({
      operation: "compatibility",
      documentBudget: plan.length,
      plannedPaths: [...plan],
      admitted: records.length,
      touches: records.filter((r) => r.used).length,
    }),
  };
}
