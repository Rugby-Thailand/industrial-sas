import { describe, expect, it } from "vitest";

import en from "../../messages/en.json";
import th from "../../messages/th.json";

/**
 * UX-167: the People module has one name (PRODUCT.md: บุคลากร / People).
 * Thai People and navigation labels never say "HR": the module and its
 * settings are บุคลากร, and the HR team is ฝ่ายบุคคล.
 */
function flatten(value: unknown, path = ""): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) =>
    flatten(child, path === "" ? key : `${path}.${key}`),
  );
}

describe("People terminology", () => {
  it("names the module บุคลากร / People in the navigation and the sidebar section", () => {
    expect(th.Navigation.hr).toBe("บุคลากร");
    expect(th.Navigation.sectionHr).toBe("บุคลากร");
    expect(en.Navigation.hr).toBe("People");
    expect(en.Navigation.sectionHr).toBe("People");
    expect(th.Navigation.hrSettings).toBe("ตั้งค่าบุคลากร");
  });

  it("keeps HR out of Thai navigation and People screen labels", () => {
    const withHr = [
      ...flatten(th.Navigation, "Navigation"),
      ...flatten(th.Hr, "Hr"),
    ].filter(([, message]) => /\bHR\b/.test(message));
    expect(withHr).toEqual([]);
  });
});
