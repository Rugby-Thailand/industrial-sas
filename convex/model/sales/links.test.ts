import { describe, expect, it } from "vitest";

import { callerOf, isLinkCode, isProgram } from "./links";

describe("a code", () => {
  it("is 43 letters of base64url and nothing else", () => {
    expect(isLinkCode("aZ09_-".padEnd(43, "x"))).toBe(true);
    for (const text of [
      "",
      "x".repeat(42),
      "x".repeat(44),
      `${"x".repeat(42)} `,
    ])
      expect(isLinkCode(text)).toBe(false);
    expect(isLinkCode(`${"x".repeat(43)}\n`)).toBe(false);
  });
});

describe("whom a wrong code counts for", () => {
  it.each([
    ["203.0.113.7", "203.0.113.7"],
    ["::ffff:203.0.113.7", "203.0.113.7"],
    // One home or one phone has the whole second half for itself.
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2"],
    ["2001:db8:1:2::9", "2001:db8:1:2"],
    ["2001:0DB8:0001:0002::", "2001:db8:1:2"],
    ["2001:db8::1", "2001:db8:0:0"],
    ["::1", "0:0:0:0"],
    ["fe80::1%en0", "fe80:0:0:0"],
  ])("%s is %s", (ip, caller) => {
    expect(callerOf(ip)).toBe(caller);
  });
});

describe("a program that opens links by itself", () => {
  it.each([
    "facebookexternalhit/1.1;line-poker/1.0",
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    "WhatsApp/2.23.20.0",
    "Mozilla/5.0 HeadlessChrome/120.0.0.0 Safari/537.36",
  ])("is not a person: %s", (agent) => expect(isProgram(agent)).toBe(true));

  it.each([
    null,
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/13.20.0",
    "Mozilla/5.0 (Linux; Android 13; CUBOT NOTE 20) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36",
  ])("is a person: %s", (agent) => expect(isProgram(agent)).toBe(false));
});
