/** Where this tab keeps the code and what is ticked. */
export const CODE = "driver-code";
export const TICKS = "driver-ticks";

/**
 * Takes the code out of the address, so that no picture of the screen, no link
 * that is passed on and no step back in this page has it. It stands in the page
 * as it is and runs early, but not every script waits for it, and the browser
 * may have written the whole address into its own history before. That is left
 * so: it is the driver's own phone, and the code is worth nothing once the
 * truck has left. The tab keeps the code, as a phone loads a page again that
 * was in the background.
 */
export const TAKE_CODE = `(function () {
  function take() {
    var code = location.hash.slice(1);
    if (!code) return;
    history.replaceState(history.state, "", location.pathname);
    window.driverCode = code;
    try {
      if (sessionStorage.getItem("${CODE}") !== code)
        sessionStorage.removeItem("${TICKS}");
      sessionStorage.setItem("${CODE}", code);
    } catch (error) {}
  }
  take();
  addEventListener("hashchange", take);
})();`;
