import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { OrderStatus } from "../../../../convex/model/sales/orders";
import { typedClientRef, type RefValue } from "@/lib/convex/clientRef";
import type { SalesAnswer } from "../useSalesCommand";

export const orderRefs = {
  waiting: typedClientRef(api.sales.ordersReads.waiting),
  list: typedClientRef(api.sales.ordersReads.list),
  find: typedClientRef(api.sales.ordersReads.find),
  get: typedClientRef(api.sales.ordersReads.get),
  history: typedClientRef(api.sales.ordersReads.history),
  known: typedClientRef(api.sales.ordersReads.known),
  products: typedClientRef(api.sales.ordersReads.products),
  people: typedClientRef(api.sales.ordersReads.people),
  follow: typedClientRef(api.sales.ordersFollow.get),
  stock: typedClientRef(api.sales.ordersFollow.stock),
  places: typedClientRef(api.sales.ordersFollow.places),
  reminder: typedClientRef(api.sales.settings.reminder),
};
export const orderWrites = {
  create: api.sales.orders.create,
  fromQuotation: api.sales.orders.fromQuotation,
  save: api.sales.orders.save,
  drop: api.sales.orders.drop,
  ask: api.sales.ordersQuestions.ask,
  askNewPrice: api.sales.ordersQuestions.askNewPrice,
  askDays: api.sales.ordersQuestions.askDays,
  answer: api.sales.ordersQuestions.answer,
  reopen: api.sales.ordersQuestions.reopen,
  confirm: api.sales.ordersConfirm.confirm,
  agree: api.sales.ordersConfirm.agree,
  startAnyway: api.sales.ordersConfirm.startAnyway,
  refuse: api.sales.ordersConfirm.refuseOrder,
  startFile: api.sales.ordersFiles.start,
  finishFile: api.sales.ordersFiles.finish,
  removeFile: api.sales.ordersFiles.remove,
  signFiles: api.sales.ordersFiles.sign,
  send: api.sales.ordersSends.send,
  takeBack: api.sales.ordersSends.takeBack,
  keep: api.sales.ordersKept.keep,
  saveReminder: api.sales.settings.saveReminder,
};

export type OrderDetail = NonNullable<RefValue<typeof orderRefs.get>>;
export type OrderRow = RefValue<typeof orderRefs.find>[number];
export type OrderLine = OrderDetail["lines"][number];
export type OrderQuestion = OrderDetail["questions"][number];
export type OrderOffer = NonNullable<OrderDetail["offer"]>;
export type OrderJob = OrderDetail["jobs"][number];
export type OrderEvent = RefValue<typeof orderRefs.history>["events"][number];
export type KnownItem = RefValue<typeof orderRefs.known>[number];
export type OrderProduct = RefValue<
  typeof orderRefs.products
>["products"][number];

export type OrderFollow = NonNullable<RefValue<typeof orderRefs.follow>>;
export type FollowLine = OrderFollow["lines"][number];
export type FollowDelivery = FollowLine["deliveries"][number];
export type OrderPlace = RefValue<typeof orderRefs.places>[number];
export type OrderPays = NonNullable<OrderOffer["pays"]>;

/** What every write of an order gives back. */
export interface OrderSaved {
  readonly orderId: Id<"salesOrders">;
  readonly revision: number;
  readonly answers: number;
  readonly status: OrderStatus;
  readonly versionNo: number;
}
export type OrderAnswer = SalesAnswer<OrderSaved>;
