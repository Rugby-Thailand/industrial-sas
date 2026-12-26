import type { FunctionReturnType } from "convex/server";
import type { api } from "../../../convex/_generated/api";

export type SignBoard = Extract<
  FunctionReturnType<typeof api.customers.signs.companies>,
  { ok: true }
>["value"];
export type SignCompany = SignBoard["companies"][number];
export type SignCustomer = SignCompany["customers"][number];
