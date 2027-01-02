import { render, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("next-intl/server", () => ({ setRequestLocale: () => undefined }));

import PrivacyPage from "./page";

/** What the chats save of a message, and what is said about it. */
const SAVED = {
  en: ["messages", "photos", "videos", "voice messages", "files", "places"],
  th: ["ข้อความ", "รูป", "วิดีโอ", "ข้อความเสียง", "ไฟล์", "ตำแหน่ง"],
};

it("says what is saved of a chat in LINE, and that AI reads a problem, in both languages", async () => {
  const { container } = render(
    await PrivacyPage({ params: Promise.resolve({ locale: "en" }) }),
  );
  const title = screen.getByRole("heading", { name: "Customer chats in LINE" });
  const thai = container.querySelector<HTMLElement>('[lang="th"]')!;
  const english = [
    title.nextElementSibling!,
    title.nextElementSibling!.nextElementSibling!,
  ]
    .map(({ textContent }) => textContent)
    .join(" ");
  for (const word of SAVED.en) expect(english).toContain(word);
  expect(english).toMatch(/an AI service reads the words/);
  for (const word of SAVED.th) expect(thai).toHaveTextContent(word);
  expect(within(thai).getByText(/บริการ AI จะอ่านข้อความ/)).toBeVisible();
});

it("names who keeps the photos and files", async () => {
  render(await PrivacyPage({ params: Promise.resolve({ locale: "en" }) }));
  const receives = screen.getByRole("heading", {
    name: "Who receives information",
  }).nextElementSibling;
  expect(receives).toHaveTextContent(
    "Cloudflare for the storage of photos and files",
  );
});
