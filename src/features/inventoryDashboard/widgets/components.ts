import type { ComponentType } from "react";
import { DoNow, HowLate, LateTile, SoonTile } from "./alerts";
import {
  LateByCustomer,
  LateList,
  LongerThanUsual,
  ShipSoon,
} from "./delivery";
import { DataQuality } from "./dataQuality";
import type { WidgetProps } from "./parts";
import type { WidgetKey } from "./registry";
import { FullZones, SpaceUsed, ZoneList } from "./space";
import { SpaceInsights } from "./spaceInsights";
import { SpaceMap } from "./spaceMap";
import { DaysInStock, DeliveryPerformance, Flow, OnTime } from "./stats";
import {
  DaysInStockByCustomer,
  OldStockShare,
  PalletFlow,
} from "./statsTrends";
import { ByCustomer, JobsInStock, OldStock, StockAge } from "./stock";

export const WIDGET_COMPONENTS: Readonly<
  Record<WidgetKey, ComponentType<WidgetProps>>
> = {
  doNow: DoNow,
  lateTile: LateTile,
  soonTile: SoonTile,
  howLate: HowLate,
  lateList: LateList,
  shipSoon: ShipSoon,
  lateByCustomer: LateByCustomer,
  longerThanUsual: LongerThanUsual,
  jobsInStock: JobsInStock,
  oldStock: OldStock,
  stockAge: StockAge,
  byCustomer: ByCustomer,
  spaceUsed: SpaceUsed,
  fullZones: FullZones,
  spaceMap: SpaceMap,
  spaceInsights: SpaceInsights,
  zoneList: ZoneList,
  onTime: OnTime,
  daysInStock: DaysInStock,
  deliveryPerformance: DeliveryPerformance,
  flow: Flow,
  palletFlow: PalletFlow,
  oldStockShare: OldStockShare,
  daysInStockByCustomer: DaysInStockByCustomer,
  dataQuality: DataQuality,
};
