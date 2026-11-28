import { httpRouter } from "convex/server";
import { WEBHOOK_PATH_PREFIX } from "./customerLine/policy";
import { lineWebhook } from "./customerLine/transportWebhook";
import { WEBHOOK_PATH_PREFIX as HR_WEBHOOK_PATH_PREFIX } from "./hrLine/policy";
import { hrLineWebhook } from "./hrLine/webhook";
import { clerkWebhook } from "./lib/clerkWebhook";

const http = httpRouter();
http.route({ path: "/webhooks/clerk", method: "POST", handler: clerkWebhook });
http.route({
  pathPrefix: WEBHOOK_PATH_PREFIX,
  method: "POST",
  handler: lineWebhook,
});
http.route({
  pathPrefix: HR_WEBHOOK_PATH_PREFIX,
  method: "POST",
  handler: hrLineWebhook,
});
export default http;
