/** Fields that many tables of the stock have. */
import { v } from "convex/values";

export const warehouse = { warehouseId: v.id("warehouses") };
export const stamps = {
  createdAt: v.number(),
  createdByUserId: v.id("users"),
  updatedAt: v.number(),
  updatedByUserId: v.id("users"),
};
