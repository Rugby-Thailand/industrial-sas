import { httpRouter } from "convex/server";
import { WEBHOOK_PATH_PREFIX } from "./customerLine/policy";
import { lineWebhook } from "./customerLine/transportWebhook";
import { clerkWebhook } from "./lib/clerkWebhook";

import { staffLineWebhook } from "./staffLine/webhook";
import { WEBHOOK_PATH_PREFIX as staffPath } from "./staffLine/policy";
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
export default http;
