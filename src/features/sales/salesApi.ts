import { api } from "../../../convex/_generated/api";
import { typedClientRef, type RefValue } from "@/lib/convex/clientRef";

export const salesRefs = {
  waiting: typedClientRef(api.sales.reads.waiting),
  list: typedClientRef(api.sales.reads.list),
  find: typedClientRef(api.sales.reads.find),
  get: typedClientRef(api.sales.reads.get),
  history: typedClientRef(api.sales.reads.history),
  people: typedClientRef(api.sales.reads.people),
  logo: typedClientRef(api.sales.reads.logo),
  earlier: typedClientRef(api.sales.reads.earlier),
  limit: typedClientRef(api.sales.settings.get),
};
export const salesWrites = {
  create: api.sales.requests.create,
  saveRequest: api.sales.requests.saveRequest,
  askForCost: api.sales.requests.askForCost,
  useEarlierCost: api.sales.requests.useEarlierCost,
  drop: api.sales.requests.drop,
  bringBack: api.sales.requests.bringBack,
  saveCost: api.sales.costs.save,
  askContact: api.sales.costs.askContact,
  takeCostBack: api.sales.costs.takeBack,
  savePrice: api.sales.prices.save,
  priceWithoutCost: api.sales.prices.startWithoutCost,
  askCostMaker: api.sales.prices.askCostMaker,
  takePriceBack: api.sales.prices.takeBack,
  newVersion: api.sales.prices.newVersion,
  send: api.sales.sending.send,
  answer: api.sales.sending.answer,
  startFile: api.sales.files.start,
  finishFile: api.sales.files.finish,
  setFileForCustomer: api.sales.files.setForCustomer,
  removeFile: api.sales.files.remove,
  signFiles: api.sales.files.sign,
  saveLimit: api.sales.settings.save,
};

export type QuotationDetail = NonNullable<RefValue<typeof salesRefs.get>>;
export type QuotationRow = RefValue<typeof salesRefs.find>[number];
export type QuotationOffer = NonNullable<QuotationDetail["offer"]>;
export type QuotationTerms = QuotationOffer["terms"];
export type QuotationFile = QuotationDetail["files"][number];
export type QuotationRequest = QuotationDetail["request"];
export type SendWay = QuotationOffer["sentWays"][number];
export type HistoryEvent = RefValue<typeof salesRefs.history>["events"][number];
