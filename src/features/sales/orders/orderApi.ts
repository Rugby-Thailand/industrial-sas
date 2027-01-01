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
  work: typedClientRef(api.sales.ordersChange.work),
  rest: typedClientRef(api.sales.ordersClose.rest),
  moneyAfter: typedClientRef(api.sales.ordersClose.moneyAfter),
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
  came: api.sales.ordersDeposit.came,
  takeBackDeposit: api.sales.ordersDeposit.takeBack,
  askLess: api.sales.ordersDeposit.askLess,
  answerLess: api.sales.ordersDeposit.answerLess,
  startChange: api.sales.ordersChange.start,
  giveUpChange: api.sales.ordersChange.giveUp,
  closeRest: api.sales.ordersClose.closeRest,
};

export type OrderDetail = NonNullable<RefValue<typeof orderRefs.get>>;
export type OrderRow = RefValue<typeof orderRefs.find>[number];
export type OrderLine = OrderDetail["lines"][number];
export type OrderQuestion = OrderDetail["questions"][number];
export type OrderOffer = NonNullable<OrderDetail["offer"]>;
export type OrderEvent = RefValue<typeof orderRefs.history>["events"][number];
export type OrderDeposit = NonNullable<OrderDetail["deposit"]>;
export type ChangeWorkPlan = NonNullable<RefValue<typeof orderRefs.work>>;
export type RestLine = NonNullable<RefValue<typeof orderRefs.rest>>[number];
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
  /** How far the change is, while a running order is changed. */
  readonly changing?: OrderStatus;
  readonly versionNo: number;
}
export type OrderAnswer = SalesAnswer<OrderSaved>;

type QueryAnswer<T> =
  | { readonly status: "pending" }
  | { readonly status: "error" }
  | {
      readonly status: "success";
      readonly data:
        { readonly ok: true; readonly value: T } | { readonly ok: false };
    };

/** Unwraps a `useQuery_experimental` outcome; `undefined` while pending or failed. */
export const queryValue = <T>(answer: QueryAnswer<T>): T | undefined =>
  answer.status === "success" && answer.data.ok ? answer.data.value : undefined;

/** True when a `useQuery_experimental` outcome errored or returned `ok: false`. */
export const queryFailed = <T>(answer: QueryAnswer<T>): boolean =>
  answer.status === "error" || (answer.status === "success" && !answer.data.ok);
