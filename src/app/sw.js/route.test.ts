import { expect, it } from "vitest";

import { dynamic, GET } from "./route";

it("answers /sw.js with a prerendered 404 instead of a page render", () => {
  expect(dynamic).toBe("force-static");
  expect(GET().status).toBe(404);
});
