import { getAssigned, listAssigned, decide } from "./approvals";
import { listMine, getMine } from "./requests";
import { listReceiving } from "./receipts";
import { get } from "./orders";
export const purchaseReads = {
  listAssigned,
  getAssigned,
  listMine,
  getMine,
  listReceiving,
  get,
};
/** Staff LINE actions call these through runAsMember after a Confirm tap. */
export const purchaseWrites = { decide };
