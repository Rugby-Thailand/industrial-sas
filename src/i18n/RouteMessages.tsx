import { NextIntlClientProvider } from "next-intl";
import { getMessages, setRequestLocale } from "next-intl/server";
import type { ReactNode } from "react";

import {
  pickMessages,
  ROUTE_NAMESPACES,
  type RouteMessageScope,
} from "./clientMessages";

import {
  pickHrRouteMessages,
  type HrMessageWorkflow,
} from "./hrClientMessages";

import {
  barcodeScannerKeys,
  customerPickerKeys,
  pickFinishedGoodsRouteMessages,
  type FinishedGoodsMessageWorkflow,
} from "./finishedGoodsClientMessages";

export interface RouteMessagesLayoutProps {
  readonly children: ReactNode;
  readonly params: Promise<{ locale: string }>;
}

type RouteMessagesProps = {
  readonly children: ReactNode;
} & (
  | {
      readonly scope: RouteMessageScope;
      readonly hrWorkflow?: never;
      readonly finishedGoodsWorkflow?: never;
    }
  | {
      readonly hrWorkflow: HrMessageWorkflow;
      readonly scope?: never;
      readonly finishedGoodsWorkflow?: never;
    }
  | {
      readonly finishedGoodsWorkflow: FinishedGoodsMessageWorkflow;
      readonly scope?: never;
      readonly hrWorkflow?: never;
    }
) &
  (
    | {
        readonly params: Promise<{ locale: string }>;
        readonly locale?: never;
      }
    | {
        readonly locale: string;
        readonly params?: never;
      }
  );

const SHEET_PHOTO_KEYS = [
  "cameraError",
  "cameraPermission",
  "capturingPhoto",
  "openPhoto",
  "photoCameraPreview",
  "retryCamera",
  "startingCamera",
] as const;

/** The texts that a route sends to the browser. */
export function pickRouteScopeMessages(
  messages: Readonly<Record<string, unknown>>,
  scope: RouteMessageScope,
) {
  const picked = pickMessages(messages, ROUTE_NAMESPACES[scope]);
  // Customer list and detail pages render CustomerLineEntry's badge only;
  // full CustomerLine copy is scoped to the LINE child layout.
  if (
    scope === "(desktop)/master-data/customers" ||
    scope === "(desktop)/master-data/customers/[customerId]"
  ) {
    const { CustomerLine } = pickMessages(messages, ["CustomerLine"]);
    return {
      ...picked,
      CustomerLine: { needsReplyCount: CustomerLine.needsReplyCount },
    };
  }
  // The camera of the search box, the photo of a job sheet and the customer
  // field bring their own words, not all of JobScan and Customers.
  if (scope === "(desktop)/storage-map") {
    const { JobScan, Customers } = pickMessages(messages, [
      "JobScan",
      "Customers",
    ]);
    return {
      ...picked,
      JobScan: Object.fromEntries(
        [...barcodeScannerKeys, ...SHEET_PHOTO_KEYS].map((key) => [
          key,
          JobScan[key],
        ]),
      ),
      Customers: Object.fromEntries(
        customerPickerKeys.map((key) => [key, Customers[key]]),
      ),
    };
  }
  // The link page names the member's roles, and nothing else of Access.
  if (scope === "(line)") {
    const { Access } = pickMessages(messages, ["Access"]);
    return { ...picked, Access: { builtinRoles: Access.builtinRoles } };
  }
  return picked;
}

export async function RouteMessages(props: RouteMessagesProps) {
  const { children } = props;
  const locale =
    props.locale === undefined ? (await props.params).locale : props.locale;
  setRequestLocale(locale);
  const messages = await getMessages();
  const selected = props.hrWorkflow
    ? pickHrRouteMessages(messages, props.hrWorkflow)
    : props.finishedGoodsWorkflow
      ? pickFinishedGoodsRouteMessages(messages, props.finishedGoodsWorkflow)
      : pickRouteScopeMessages(messages, props.scope);

  return (
    <NextIntlClientProvider messages={selected}>
      {children}
    </NextIntlClientProvider>
  );
}
