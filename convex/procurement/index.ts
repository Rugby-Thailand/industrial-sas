import { listAssigned } from "./approvals";
import { listMine, getMine } from "./requests";
import { listReceiving } from "./receipts";
import { get } from "./orders";
export const purchaseReads = {
  listAssigned,
  listMine,
  getMine,
  listReceiving,
  get,
};
