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
      : pickMessages(messages, ROUTE_NAMESPACES[props.scope]);

  return (
    <NextIntlClientProvider messages={selected}>
      {children}
    </NextIntlClientProvider>
  );
}
