import { registerTestMutation } from "@tests/fixtures/convex-mutation";
import { server } from "@tests/fixtures/inventory-ui";
import { renderWithIntl } from "@tests/fixtures/intl-render";
import { finishedGoodProduct } from "@tests/fixtures/finished-goods-ui";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getFunctionName } from "convex/server";
import { axe } from "jest-axe";
import { beforeEach, expect, it, vi } from "vitest";
import { fgRefs, type Product } from "@/lib/convex/finishedGoodsApi";
import {
  boxesOffStandard,
  PackingCustomer,
  PackQuantityWarning,
} from "./PackingCustomer";
import { initialDraft, type Format } from "./packingDraft";
import { newPackingRow } from "./packingRows";

const FOR_PRODUCT = getFunctionName(fgRefs.productRequirements);
const product = {
  ...finishedGoodProduct,
  customerPartNo: "TR-778",
  customerPartName: "Carton lid",
  standardPackQty: 50,
} as Product;
const draft = (
  quantities: readonly number[],
  storageFormat: Format = "BOX",
) => ({
  ...initialDraft(),
  storageFormat,
  rows: quantities.map((quantity) => newPackingRow(String(quantity))),
});
const show = (item: Product = product) =>
  renderWithIntl(<PackingCustomer warehouseId="warehouse-a" product={item} />, {
    locale: "en",
    workspace: false,
    finishedGoodsWorkflow: "packing",
  });
beforeEach(() => {
  registerTestMutation(fgRefs.signProductPhotos, async () => ({
    ok: true,
    value: [{ documentId: "doc-1", url: "https://files.test/doc-1" }],
  }));
});

it("shows the customer's part number, packing rules and photos, but no shipping rule", async () => {
  server.answers[FOR_PRODUCT] = () => ({
    customer: {
      customerId: "customer-a",
      name: "Siam Steel",
      requirements: {
        palletType: "PLASTIC",
        partialDeliveryAllowed: false,
        rules: [
          { text: "Label up", appliesTo: "PACKING" },
          { text: "Gate 3 only", appliesTo: "SHIPPING" },
        ],
      },
      sites: [],
    },
    photos: [{ documentId: "doc-1", title: "Packed box" }],
  });
  const { container } = show();
  const card = screen.getByRole("region", { name: "Customer requirements" });
  expect(card).toHaveTextContent("Siam Steel");
  expect(card).toHaveTextContent("Customer part no.: TR-778 · Carton lid");
  expect(card).toHaveTextContent("50 pieces per box");
  expect(within(card).getByText("Use plastic pallets")).toBeVisible();
  expect(within(card).getByText("Label up")).toBeVisible();
  expect(within(card).queryByText("Gate 3 only")).toBeNull();
  expect(card).not.toHaveTextContent("No part deliveries");

  const photo = await within(card).findByRole("button", {
    name: "Open photo: Packed box",
  });
  await vi.waitFor(() => expect(photo).toBeEnabled());
  await userEvent.click(photo);
  const dialog = screen.getByRole("dialog", { name: "Packed box" });
  expect(
    within(dialog).getByRole("img", { name: "Packed box" }),
  ).toHaveAttribute("src", "https://files.test/doc-1");
  expect(await axe(container)).toHaveNoViolations();
});

it("stays away when the product has no customer, or the customer asks for nothing", () => {
  server.answers[FOR_PRODUCT] = () => null;
  const first = show();
  expect(screen.queryByRole("region")).toBeNull();
  first.unmount();
  server.answers[FOR_PRODUCT] = () => ({
    customer: {
      customerId: "customer-a",
      name: "Siam Steel",
      requirements: null,
      sites: [],
    },
    photos: [],
  });
  show(finishedGoodProduct);
  expect(screen.queryByRole("region")).toBeNull();
});

it("compares boxes, forgives one part-filled last box and leaves pallets alone", () => {
  const off = (quantities: number[], format?: Format) =>
    boxesOffStandard(50, draft(quantities, format)).map(({ index }) => index);
  expect(off([50, 50])).toEqual([]);
  expect(off([50, 50, 20])).toEqual([]);
  expect(off([40])).toEqual([0]);
  expect(off([50, 60])).toEqual([1]);
  expect(off([50, 20, 30])).toEqual([1, 2]);
  expect(off([500], "PALLET")).toEqual([]);
  expect(boxesOffStandard(undefined, draft([40]))).toEqual([]);
});

it("names the boxes that differ and offers the customer's quantity", async () => {
  const onUse = vi.fn();
  renderWithIntl(
    <PackQuantityWarning
      product={product}
      draft={draft([40, 40, 40, 40, 40])}
      boxName={(index) => `Box ${index + 1}`}
      disabled={false}
      onUse={onUse}
    />,
    { locale: "en", workspace: false, finishedGoodsWorkflow: "packing" },
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "The customer asks for 50 pieces per box. Different: Box 1 (40), Box 2 (40), Box 3 (40), and 2 more. You can still save.",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Split by 50 pieces per box" }),
  );
  expect(onUse).toHaveBeenCalledWith("50");
});

it("shows a photo that can't be opened as unavailable, not as a broken picture", async () => {
  server.answers[FOR_PRODUCT] = () => ({
    customer: {
      customerId: "customer-a",
      name: "Siam Steel",
      requirements: null,
      sites: [],
    },
    photos: [{ documentId: "doc-1", title: "Packed box" }],
  });
  show();
  const photo = screen.getByRole("button", {
    name: "Open photo: Packed box",
  });
  expect(photo).toBeDisabled();
  expect(photo).toHaveAttribute("aria-busy", "true");
  await vi.waitFor(() => expect(photo).toBeEnabled());
  fireEvent.error(photo.querySelector("img")!);
  expect(photo.querySelector("img")).toBeNull();
  expect(photo).toBeDisabled();
});
