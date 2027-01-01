/** Where this tab keeps the code, and what is typed and not sent. */
export const CODE = "quotation-code";
export const TYPED = "quotation-typed";

/**
 * Runs before the page. It takes the code out of the address, so that no
 * picture of the screen, no link that is passed on and no report has it. The
 * tab keeps it, as a phone loads a page again that was in the background. The
 * browser may have written the whole address into its own history before:
 * that is the customer's own phone, and closing the link ends the code.
 *
 * It also takes light or dark from the phone.
 */
export const PAGE_SCRIPT = `(function () {
  function take() {
    var code = location.hash.slice(1);
    if (!code) return;
    window.quotationCode = code;
    try {
      if (sessionStorage.getItem("${CODE}") !== code)
        sessionStorage.removeItem("${TYPED}");
      sessionStorage.setItem("${CODE}", code);
      history.replaceState(history.state, "", location.pathname);
    } catch (error) {}
  }
  take();
  addEventListener("hashchange", take);
  var dark = matchMedia("(prefers-color-scheme: dark)");
  function paint() {
    document.documentElement.classList.toggle("dark", dark.matches);
  }
  paint();
  dark.addEventListener("change", paint);
})();`;
