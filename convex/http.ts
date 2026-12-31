import { httpRouter } from "convex/server";
import { WEBHOOK_PATH_PREFIX } from "./customerLine/policy";
import { lineWebhook } from "./customerLine/transportWebhook";
import { clerkWebhook } from "./lib/clerkWebhook";

import { staffLineWebhook } from "./staffLine/webhook";
import { WEBHOOK_PATH_PREFIX as staffPath } from "./staffLine/policy";
import { QUOTATION_FILE_PATH } from "./model/sales/links";
import { file as quotationFile } from "./sales/customerPage";
const http = httpRouter();
http.route({ path: "/webhooks/clerk", method: "POST", handler: clerkWebhook });
http.route({
  pathPrefix: WEBHOOK_PATH_PREFIX,
  method: "POST",
  handler: lineWebhook,
});
http.route({
  pathPrefix: staffPath,
  method: "POST",
  handler: staffLineWebhook,
});
http.route({
  path: QUOTATION_FILE_PATH,
  method: "POST",
  handler: quotationFile,
});
export default http;
