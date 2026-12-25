"use client";

import type { DeskPage, TradePage } from "../desk/pages";
import { ArrivePage } from "./ArrivePage";
import { ComeBackPage } from "./ComeBackPage";
import { InOutPage } from "./InOutPage";
import { LoadPage } from "./LoadPage";
import { SentPage } from "./SentPage";
import { ShipmentPage } from "./ShipmentPage";
import { ShipPage } from "./ShipPage";

export function TradePages({
  page: { at, id, tab },
}: {
  readonly page: DeskPage & { readonly at: TradePage };
}) {
  switch (at) {
    case "io":
      return <InOutPage tab={tab} />;
    case "ship":
      return <ShipPage key={id} id={id} tab={tab} />;
    case "shipment":
      return <ShipmentPage id={id} />;
    case "load":
      return <LoadPage id={id} />;
    case "sent":
      return <SentPage id={id} />;
    case "comeBack":
      return <ComeBackPage key={id} id={id} />;
    case "arrive":
      return <ArrivePage id={id} />;
  }
}
