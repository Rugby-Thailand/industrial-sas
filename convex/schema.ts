import {
  defineSchema,
  type DataModelFromSchemaDefinition,
} from "convex/server";

import { aiUsageTables } from "./aiUsage/schema";
import { chatGlobalTables, chatTables } from "./chat/schema";
import {
  customerLineGlobalTables,
  customerLineTables,
} from "./customerLine/schema";
import { customerTables } from "./customers/schema";
import { dashboardTables } from "./dashboard/schema";
import { finishedGoodsTables } from "./finishedGoods/schema";
import { hrTables } from "./hr/schema";
import { coreTables } from "./lib/coreSchema";
import { procurementTables } from "./procurement/schema";
import { salesGlobalTables, salesTables } from "./sales/schema";
import { staffLineTables, staffLineGlobalTables } from "./staffLine/schema";
import { stockGlobalTables, stockTables } from "./stock/schema";
import { storageLayoutTables } from "./storageLayouts/schema";

const schema = defineSchema({
  ...coreTables,
  ...hrTables,
  ...aiUsageTables,
  ...chatTables,
  ...chatGlobalTables,
  ...customerTables,
  ...customerLineTables,
  ...staffLineTables,
  ...staffLineGlobalTables,
  ...customerLineGlobalTables,
  ...procurementTables,
  ...salesTables,
  ...finishedGoodsTables,
  ...storageLayoutTables,
  ...stockTables,
  ...salesGlobalTables,
  ...stockGlobalTables,
  ...dashboardTables,
});

export default schema;

export type DataModel = DataModelFromSchemaDefinition<typeof schema>;
