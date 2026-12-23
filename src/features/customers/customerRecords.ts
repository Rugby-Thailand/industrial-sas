import type { api } from "../../../convex/_generated/api";
import type { RefValue } from "@/lib/convex/clientRef";

export type SavedRequirements = NonNullable<
  RefValue<typeof api.customers.requirements.getCustomerRequirements>
>;
export type Places = NonNullable<
  RefValue<typeof api.customers.places.getCustomerPlaces>
>;
export type Site = Places["sites"][number];
export type Contact = Places["contacts"][number];
export type CustomerDocument = RefValue<
  typeof api.customers.documents.listCustomerDocuments
>[number];
export type Complaint = RefValue<
  typeof api.customers.records.listCustomerComplaints
>[number];
export type Container = RefValue<
  typeof api.customers.records.listCustomerContainers
>[number];
export type CustomerWork = NonNullable<
  RefValue<typeof api.customers.due.getCustomerWork>
>;
export type ActivityEvent = NonNullable<
  RefValue<typeof api.customers.activity.getCustomerActivity>
>[number];

/** A document by name, with its revision when it has one. */
export const documentLabel = (document: {
  readonly title: string;
  readonly revision?: string | undefined;
}) => [document.title, document.revision].filter(Boolean).join(" · ");

/** The answer of an allowed read; undefined while it loads or when refused. */
export const answered = <T>(
  outcome: { ok: true; value: T } | { ok: false } | undefined,
): T | undefined => (outcome?.ok ? outcome.value : undefined);
