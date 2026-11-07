import {
  cacheActionPermission,
  cacheActionShape,
} from "./clerk-cache-action.mjs";
import { authHttpPermission, boundDevBrowserValue } from "./auth-http.mjs";
import { describeRefusedHttp } from "./http-diagnostics.mjs";
import { createCaptureReadFault } from "./capture-read-faults.mjs";
import { assertUnsentProductSave } from "./guard-pending.mjs";
import { resolveAuthRedirects } from "./auth-redirects.mjs";
import {
  clerkAssetDiagnosticPath,
  isClerkAssetRequest,
  resolveClerkAsset,
} from "./clerk-asset.mjs";

export const REVIEWED = Object.freeze({
  warehouseId: "nh7dx3djz6zs7tspx126prhr4h8ep4w2",
  zoneId: "n57dsg23bxprqxhfc202aa9v3s8ep571",
  locationId: "kh7abbj0brj7h3fkc4cwzdxz7d8epb1f",
  xMm: 0,
  yMm: 0,
  zMm: 0,
  rotation: 0,
  widthMm: 1000,
  lengthMm: 1000,
  depthMm: 1000,
  heightMm: 1000,
});
const requireThat = (value, message) => {
  if (!value) throw Error(message);
};
const noSupports = (value) =>
  !Object.hasOwn(value, "supportPositionId") &&
  !Object.hasOwn(value, "supportPalletId");
const exact = (actual, expected) =>
  Object.entries(expected).every(([key, value]) => actual?.[key] === value);
const onlyKeys = (value, keys) =>
  Object.keys(value).every((key) => keys.includes(key));
export function assertDestination(candidate, zone) {
  requireThat(
    exact(candidate, {
      zoneId: REVIEWED.zoneId,
      xMm: 0,
      yMm: 0,
      zMm: 0,
      rotation: 0,
      widthMm: 1000,
      depthMm: 1000,
      heightMm: 1000,
    }) && noSupports(candidate),
    "Reviewed floor destination/rectangle mismatch",
  );
  requireThat(
    exact(zone, { zoneId: REVIEWED.zoneId, locationId: REVIEWED.locationId }),
    "Reviewed zone/location identity mismatch",
  );
  requireThat(
    exact(candidate.support, {
      xMm: 0,
      yMm: 0,
      zMm: 0,
      widthMm: 2000,
      depthMm: 2000,
      heightMm: 3000,
    }),
    "Reviewed 2m floor support/elevation mismatch",
  );
  requireThat(
    exact(zone.zone, {
      xMm: 0,
      yMm: 0,
      baseElevationMm: 0,
      widthMm: 2000,
      depthMm: 2000,
      maxStackHeightMm: 3000,
    }),
    "Reviewed zone geometry mismatch",
  );
  requireThat(
    Array.isArray(zone.occupied) &&
      zone.occupied.length === 0 &&
      zone.unmeasuredPalletCount === 0 &&
      candidate.measuredAreaPartial === false &&
      Array.isArray(zone.unavailable) &&
      zone.unavailable.length === 0,
    "Reviewed footprint is not authoritatively empty",
  );
  requireThat(
    exact(candidate.checks, {
      boundary: true,
      height: true,
      collision: true,
    }) && candidate.checks.storageCondition !== "MISMATCH",
    "Reviewed geometry is not eligible",
  );
}
export function assertMutation(
  path,
  args,
  { run, products, units, reservationReady },
) {
  requireThat(
    args?.warehouseId === REVIEWED.warehouseId &&
      typeof args.requestId === "string" &&
      args.requestId.length > 0,
    "Write warehouse/request ownership refusal",
  );
  if (path === "finishedGoods/workflow:saveProduct") {
    requireThat(
      onlyKeys(args, [
        "warehouseId",
        "requestId",
        "sku",
        "name",
        "unit",
        "storageCondition",
        "notes",
        "customerReference",
        "productReference",
        "draft",
      ]) &&
        args.sku === run + "-P01" &&
        args.name === run + " product" &&
        args.storageCondition === "ANY" &&
        args.unit === (run.includes("-th-") ? "ชิ้น" : "pieces") &&
        args.draft === false &&
        [args.notes, args.customerReference, args.productReference].every(
          (v) => v === "",
        ) &&
        products.length === 0,
      "Product ownership refusal",
    );
  } else if (path === "finishedGoods/batches:commitBatch") {
    requireThat(
      onlyKeys(args, [
        "warehouseId",
        "requestId",
        "productId",
        "lot",
        "totalQuantity",
        "storageFormat",
        "splitMode",
        "capacity",
        "simplePacking",
        "sameSize",
        "packages",
      ]) &&
        products.length === 1 &&
        args.productId === products[0] &&
        args.lot === run + "-B01" &&
        args.totalQuantity === 1 &&
        args.storageFormat === "PALLET" &&
        args.simplePacking === false &&
        args.sameSize === true &&
        args.splitMode === "CAPACITY" &&
        args.capacity === 1 &&
        Array.isArray(args.packages) &&
        args.packages.length === 1,
      "Batch ownership/format refusal",
    );
    const pack = args.packages[0];
    requireThat(
      onlyKeys(pack, [
        "quantity",
        "lengthMm",
        "widthMm",
        "heightMm",
        "dimensionsChecked",
      ]) &&
        exact(pack, {
          quantity: 1,
          lengthMm: 1000,
          widthMm: 1000,
          heightMm: 1000,
          dimensionsChecked: true,
        }),
      "Batch dimensions must be the reviewed checked 1m cube",
    );
  } else if (path === "finishedGoods/workflow:reserve") {
    requireThat(
      reservationReady &&
        units.length === 1 &&
        args.palletId === units[0].id &&
        noSupports(args) &&
        onlyKeys(args, [
          "warehouseId",
          "requestId",
          "palletId",
          "zoneId",
          "xMm",
          "yMm",
          "rotation",
          "expectedMeasurementUpdatedAt",
        ]) &&
        exact(args, { zoneId: REVIEWED.zoneId, xMm: 0, yMm: 0, rotation: 0 }) &&
        args.expectedMeasurementUpdatedAt === units[0].updatedAt,
      "Reservation identity/geometry refusal",
    );
  } else throw Error("Unapproved mutation path");
}
export function assertUnit(unit, productId, batchId) {
  requireThat(
    exact(unit, {
      warehouseId: REVIEWED.warehouseId,
      productId,
      preparationBatchId: batchId,
      quantity: 1,
      storageFormat: "PALLET",
      lengthMm: 1000,
      widthMm: 1000,
      heightMm: 1000,
    }),
    "Persisted unit geometry/ownership mismatch",
  );
}
export function assertPlacement(detail, unitId) {
  requireThat(
    detail.pallet._id === unitId && detail.pallet.status === "RESERVED",
    "Persisted reserved unit mismatch",
  );
  requireThat(
    exact(detail.placement, {
      palletId: unitId,
      zoneId: REVIEWED.zoneId,
      locationId: REVIEWED.locationId,
      xMm: 0,
      yMm: 0,
      zMm: 0,
      rotation: 0,
      widthMm: 1000,
      depthMm: 1000,
      heightMm: 1000,
      status: "RESERVED",
    }) && noSupports(detail.placement),
    "Persisted placement differs from reviewed rectangle",
  );
  requireThat(
    detail.destination?.zoneId === REVIEWED.zoneId &&
      detail.destination?.locationId === REVIEWED.locationId &&
      noSupports(detail.destination) &&
      exact(detail.destination.support, {
        xMm: 0,
        yMm: 0,
        zMm: 0,
        widthMm: 2000,
        depthMm: 2000,
        heightMm: 3000,
      }),
    "Persisted destination support mismatch",
  );
}

export function createAccounting(changed = () => {}) {
  const state = {
    authFrozen: false,
    authDeliveries: [],
    deliveries: [],
    refusals: [],
    uncertainties: [],
    sessionsClosed: false,
    transportsClosed: false,
  };
  const changedState = () => changed(state);
  return {
    state,
    freezeAuth() {
      state.authFrozen = true;
      changedState();
    },
    authStart(path) {
      requireThat(!state.authFrozen, "New auth delivery frozen");
      const entry = { path, status: "forwarded" };
      state.authDeliveries.push(entry);
      changedState();
      return entry;
    },
    authRespond(entry, status) {
      requireThat(
        entry.status === "forwarded",
        "Auth response already accounted",
      );
      entry.status = "responded";
      entry.httpStatus = status;
      changedState();
    },
    hold(socket, message) {
      requireThat(
        !state.deliveries.some(
          (d) =>
            d.path === message.udfPath ||
            d.requestId === message.args[0].requestId ||
            (d.socket === socket && d.transportRequestId === message.requestId),
        ),
        "No duplicate or retry writes allowed",
      );
      const entry = {
        socket,
        transportRequestId: message.requestId,
        path: message.udfPath,
        requestId: message.args[0].requestId,
        status: "held",
      };
      state.deliveries.push(entry);
      changedState();
      return entry;
    },
    forward(entry, send, canSend) {
      requireThat(entry.status === "held", "Write may only be delivered once");
      requireThat(
        !state.refusals.length &&
          !state.authFrozen &&
          !state.uncertainties.length &&
          !state.sessionsClosed &&
          !state.transportsClosed &&
          typeof canSend === "function" &&
          canSend(),
        "Final delivery refused: operation disarmed, transport closed or accounting unsafe",
      );
      entry.status = "forwarded";
      changedState();
      try {
        send();
      } catch {
        state.uncertainties.push("Delivery threw after forwarding began");
        changedState();
        throw Error("Uncertain delivery");
      }
    },
    respond(socket, response) {
      const entry = state.deliveries.find(
        (d) =>
          d.socket === socket && d.transportRequestId === response.requestId,
      );
      if (
        !entry ||
        entry.status !== "forwarded" ||
        typeof response.success !== "boolean"
      ) {
        state.uncertainties.push(
          "Unknown, duplicate or premature mutation response",
        );
        changedState();
        return;
      }
      entry.status = "responded";
      entry.response = response;
      changedState();
    },
    disconnect(socket) {
      for (const entry of state.deliveries.filter((d) => d.socket === socket)) {
        if (entry.status === "forwarded")
          state.uncertainties.push(
            "Socket disconnected with an unacknowledged delivery",
          );
        if (entry.status === "held") entry.status = "abandoned-before-send";
      }
      changedState();
    },
    refuse(reason) {
      state.refusals.push(reason);
      changedState();
    },
    uncertain(reason) {
      state.uncertainties.push(reason);
      changedState();
    },
    closed() {
      state.sessionsClosed = true;
      state.transportsClosed = true;
      for (const entry of state.deliveries)
        if (entry.status === "held") entry.status = "abandoned-before-send";
      changedState();
    },
    safe() {
      return (
        state.sessionsClosed &&
        state.transportsClosed &&
        !state.refusals.length &&
        !state.uncertainties.length &&
        state.authDeliveries.every((d) => d.status === "responded") &&
        state.deliveries.every((d) =>
          ["responded", "abandoned-before-send"].includes(d.status),
        )
      );
    },
  };
}

export function frameKind(message) {
  if (
    !message ||
    typeof message !== "object" ||
    Object.hasOwn(message, "componentPath")
  )
    return "deny";
  if (message.type === "Mutation")
    return onlyKeys(message, ["type", "requestId", "udfPath", "args"]) &&
      Number.isInteger(message.requestId) &&
      typeof message.udfPath === "string" &&
      Array.isArray(message.args) &&
      message.args.length === 1
      ? "mutation"
      : "deny";
  if (message.type === "Connect")
    return onlyKeys(message, [
      "type",
      "sessionId",
      "connectionCount",
      "lastCloseReason",
      "maxObservedTimestamp",
      "clientTs",
    ])
      ? "read"
      : "deny";
  if (
    message.type === "Authenticate" &&
    ["User", "None"].includes(message.tokenType) &&
    onlyKeys(message, ["type", "tokenType", "value", "baseVersion"])
  )
    return "read";
  if (
    message.type === "ModifyQuerySet" &&
    onlyKeys(message, ["type", "baseVersion", "newVersion", "modifications"]) &&
    Array.isArray(message.modifications) &&
    message.modifications.every(
      (q) =>
        q &&
        ["Add", "Remove"].includes(q.type) &&
        onlyKeys(
          q,
          q.type === "Add"
            ? ["type", "queryId", "udfPath", "args", "journal"]
            : ["type", "queryId"],
        ),
    )
  )
    return "read";
  return "deny"; // Actions, Events, admin authentication and unknown frames.
}

export function httpPermission(
  { url, method, body, headers = {} },
  { base, auth },
) {
  const target = new URL(url);
  const app = new URL(base);
  let pathname;
  try {
    pathname = decodeURIComponent(target.pathname)
      .replaceAll("\\", "/")
      .replace(/\/+/g, "/");
  } catch {
    return "deny";
  }
  if (
    Object.keys(headers).some((key) =>
      ["x-http-method-override", "x-method-override", "x-http-method"].includes(
        key.toLowerCase(),
      ),
    )
  )
    return "deny";
  const overrideBody = new URLSearchParams(body ?? "");
  if (overrideBody.has("_method") || overrideBody.has("__method"))
    return "deny";
  if (target.origin === auth.origin && method === "POST")
    return authHttpPermission({ url, method, body, headers }, { auth });
  if (target.searchParams.has("_method") || target.searchParams.has("__method"))
    return "deny";
  if (
    ["127.0.0.1", "localhost", "[::1]", "0.0.0.0"].includes(target.hostname)
  ) {
    if (target.origin !== app.origin || /^\/api(?:\/|$)/i.test(pathname))
      return "deny";
    if (method === "POST")
      return cacheActionPermission(
        { url, method, body, headers },
        { base, auth },
      );
    return ["GET", "HEAD"].includes(method) ? "read" : "deny";
  }
  if (["GET", "HEAD"].includes(method)) return "read";
  return "deny";
}

export async function installContextFence(
  context,
  {
    base,
    auth,
    accounting,
    onMutation,
    nextSocketId,
    diagnostic = () => {},
    readFault,
    documents,
    authDrain,
    unsentProductSave,
  },
) {
  if (readFault !== undefined && onMutation)
    throw Error("Read simulation cannot accompany mutation capability");
  if (unsentProductSave !== undefined) {
    assertUnsentProductSave(unsentProductSave, accounting);
    if (readFault !== undefined || onMutation)
      throw Error(
        "Unsent interception cannot coexist with faults or delivery capability",
      );
  }
  // Validate before any page or transport registration. Each socket gets its own query IDs.
  createCaptureReadFault(readFault);
  await context.addInitScript(() => {
    // No Worker realm can bypass the page/frame transport routes. Pinned SDK
    // feature detection selects its existing main-thread timer fallback.
    for (const name of ["Worker", "SharedWorker"])
      Object.defineProperty(globalThis, name, {
        configurable: false,
        writable: false,
        value: undefined,
      });
  });
  await documents?.install(context);
  const handleHttp = async (route) => {
    const request = route.request();
    const target = new URL(request.url());
    // Never emit queries, bodies, identifiers, headers, or raw error messages.
    const endpoint = {
      origin:
        target.origin === new URL(base).origin
          ? "app"
          : target.origin === auth.origin
            ? "auth"
            : "external",
      method: request.method(),
      path:
        clerkAssetDiagnosticPath(request.url(), auth) ??
        target.pathname
          .split("/")
          .map((part) =>
            [
              "",
              "th",
              "en",
              "sign-in",
              "finished-goods",
              "v1",
              "client",
              "sign_ins",
              "sessions",
              "tokens",
              "convex",
              "touch",
              "environment",
              "_next",
              "static",
              "api",
            ].includes(part)
              ? part
              : "[redacted]",
          )
          .join("/"),
    };
    let documentView;
    const cacheRequest =
      target.origin === base &&
      target.pathname === "/th/sign-in" &&
      request.method() === "POST";
    const tokenRequest =
      target.origin === auth.origin &&
      auth.sessionId &&
      [
        `/v1/client/sessions/${auth.sessionId}/tokens`,
        `/v1/client/sessions/${auth.sessionId}/tokens/convex`,
      ].includes(target.pathname) &&
      request.method() === "POST";
    const sessionTouchRequest =
      target.origin === auth.origin &&
      auth.sessionId &&
      target.pathname === `/v1/client/sessions/${auth.sessionId}/touch` &&
      request.method() === "POST";
    if (cacheRequest || tokenRequest || sessionTouchRequest)
      documentView = await documents?.capture(request, {
        purpose: cacheRequest
          ? "cache"
          : sessionTouchRequest
            ? "session-touch"
            : "tokens",
        intent: sessionTouchRequest
          ? (new URLSearchParams(request.postData() ?? "").get("intent") ??
            undefined)
          : undefined,
        sessionId:
          auth.durableSessionId === auth.sessionId ? auth.sessionId : undefined,
        orgId: auth.orgId,
        suppliedToken:
          tokenRequest &&
          new URLSearchParams(request.postData() ?? "").getAll("token")
            .length === 1
            ? new URLSearchParams(request.postData() ?? "").get("token")
            : undefined,
      });
    let documentTouch;
    if (
      target.origin === auth.origin &&
      request.method() === "POST" &&
      target.pathname === "/v1/environment"
    ) {
      documentTouch = await documents?.capture(request);
    }
    let devBrowserValue;
    if (
      target.origin === auth.origin &&
      request.method() === "POST" &&
      target.searchParams.has("__clerk_db_jwt")
    ) {
      try {
        devBrowserValue = boundDevBrowserValue(
          await context.cookies(base),
          auth.devCookieNames,
          base,
        );
      } catch {
        accounting.refuse("Auth cookie binding unavailable");
        return route.abort("blockedbyclient");
      }
    }
    const requestAuth = () => ({
      ...auth,
      devBrowserValue,
      documentTouch,
      documentView,
    });
    const permission = httpPermission(
      {
        url: request.url(),
        method: request.method(),
        body: request.postData(),
        headers: request.headers(),
      },
      { base, auth: requestAuth() },
    );
    if (permission === "deny") {
      const tokenFields = new URLSearchParams(request.postData() ?? "");
      const documentDiagnostic =
        cacheRequest || tokenRequest || sessionTouchRequest
          ? await documents?.diagnose?.(request, {
              sessionId: auth.sessionId,
              suppliedToken:
                tokenRequest && tokenFields.getAll("token").length === 1
                  ? tokenFields.get("token")
                  : undefined,
            })
          : undefined;
      diagnostic({
        ...(documentDiagnostic ? { documentDiagnostic } : {}),
        ...endpoint,
        phase: "permission-denied",
        ...(cacheRequest
          ? {
              cacheAction: cacheActionShape(
                {
                  url: request.url(),
                  body: request.postData(),
                  headers: request.headers(),
                },
                { auth: requestAuth() },
              ),
            }
          : {}),
        ...(tokenRequest
          ? {
              tabState: ["focused", "visible", "hidden"].includes(
                new URLSearchParams(request.postData() ?? "").get("tab_state"),
              )
                ? new URLSearchParams(request.postData() ?? "").get("tab_state")
                : "[absent-or-unapproved]",
            }
          : {}),
        requestShape: describeRefusedHttp(
          {
            url: request.url(),
            body: request.postData(),
            headers: request.headers(),
          },
          { auth: requestAuth() },
        ),
      });
      accounting.refuse("Unapproved HTTP transport");
      return route.abort("blockedbyclient");
    }
    const write = [
      "sign-in",
      "auth",
      "environment-touch",
      "auth-cache-write",
      "session-touch",
    ].includes(permission);
    let delivery;
    let lifecycle;
    let signInHandle;
    let responseStatus;
    let phase = "fetch";
    try {
      // A redirected request can bypass Playwright's route callback. Never
      // automatically follow redirects, including for otherwise read-only URLs.
      // Revalidate immediately before the only delivery boundary, after any
      // asynchronous context-cookie read. Refusal/uncertainty/closure is sticky.
      if (write) {
        if (cacheRequest || tokenRequest || sessionTouchRequest)
          requireThat(
            await documents?.verify(documentView),
            "Auth document changed before delivery",
          );
        if (permission === "environment-touch")
          requireThat(
            await documents?.verify(documentTouch),
            "Touch document changed before delivery",
          );
        requireThat(
          !accounting.state.refusals.length &&
            !accounting.state.uncertainties.length &&
            !accounting.state.transportsClosed,
          "Auth delivery no longer safe",
        );
        requireThat(
          httpPermission(
            {
              url: request.url(),
              method: request.method(),
              body: request.postData(),
              headers: request.headers(),
            },
            { base, auth: requestAuth() },
          ) === permission,
          "Auth request changed before delivery",
        );
        if (auth.closing || authDrain?.frozen) {
          requireThat(
            authDrain?.frozen === true,
            "Auth delivery no longer safe",
          );
          requireThat(
            cacheRequest ||
              tokenRequest ||
              sessionTouchRequest ||
              permission === "environment-touch" ||
              permission === "sign-in",
            "Shutdown request lacks explicit owned auth capability",
          );
          // Reached only after the exact existing schema, owned document and
          // fresh final proof all pass. Unknown requests never reach this path.
          await authDrain.cancel(permission, () => route.abort("aborted"));
          return;
        }
        if (permission === "sign-in") {
          auth.signInUsed = true;
          requireThat(
            typeof auth.beginSignIn === "function" &&
              typeof auth.recordSignInResponse === "function",
            "Owned response persistence unavailable",
          );
          const form = new URLSearchParams(request.postData() ?? "");
          signInHandle = auth.beginSignIn({
            ticket: form.get("ticket"),
            strategy: form.get("strategy"),
          });
        }
        if (permission === "auth-cache-write") auth.cacheUsed = true;
        if (permission === "session-touch")
          documents.consumeSessionTouch(documentView);
        if (permission === "environment-touch")
          documents.consume(documentTouch);
        delivery = accounting.authStart(target.pathname);
        lifecycle = authDrain?.delivered(
          permission,
          accounting.state.authDeliveries.length,
        );
        diagnostic({
          kind: "auth-http-delivery",
          deliverySequence: accounting.state.authDeliveries.length,
          purpose: permission,
          method: "POST",
          override: permission === "environment-touch" ? "PATCH" : null,
          ...(permission === "session-touch"
            ? {
                intent:
                  new URLSearchParams(request.postData() ?? "").get("intent") ??
                  "[absent]",
              }
            : {}),
          ...(permission === "auth-cache-write"
            ? {
                capability: documentView.matchesUrl(request.url())
                  ? "exact-current-document"
                  : "owned-initial-ticket-removal",
              }
            : tokenRequest &&
                new URLSearchParams(request.postData() ?? "").has("token")
              ? {
                  capability: "unique-durable-owned-sdk-token",
                }
              : {}),
        });
      }
      let response = await route.fetch({
        maxRedirects: 0,
        maxRetries: 0,
        timeout: 30000,
      });
      responseStatus = response.status();
      if (responseStatus >= 300 && responseStatus < 400) {
        if (isClerkAssetRequest({ url: request.url() }, auth)) {
          phase = "public-script-redirect";
          const asset = await resolveClerkAsset(
            response,
            {
              url: request.url(),
              method: request.method(),
              resourceType: request.resourceType(),
            },
            { auth, accounting, diagnostic, fetch: globalThis.fetch },
          );
          await route.fulfill(asset);
          return;
        }
        phase = "auth-redirect";
        response = await resolveAuthRedirects(
          response,
          { url: request.url(), method: request.method() },
          {
            base,
            auth,
            accounting,
            diagnostic,
            fetch: (url, options) => context.request.fetch(url, options),
          },
        );
      }
      const status = response.status();
      responseStatus = status;
      phase = "response";
      if (permission === "auth-cache-write")
        requireThat(
          status === 200 &&
            /^text\/x-component(?:;|$)/i.test(
              response.headers()["content-type"] ?? "",
            ) &&
            !response.headers()["x-action-redirect"] &&
            !response.headers()["location"],
          "Cache action response refused",
        );
      if (status >= 300 && status < 400) throw Error("HTTP redirect refused");
      lifecycle?.phase("body");
      await response.body();
      if (permission === "sign-in") {
        phase = "session-identity";
        lifecycle?.phase("session-identity");
        const json = await response.json();
        // Retain this exact returned identity for cleanup even if durable
        // receipt persistence fails; fulfillment still waits for persistence.
        auth.sessionId =
          status === 200 &&
          typeof json.response?.created_session_id === "string" &&
          /^sess_[A-Za-z0-9]+$/.test(json.response.created_session_id)
            ? json.response.created_session_id
            : undefined;
        const result = auth.recordSignInResponse(signInHandle, {
          ticket: new URLSearchParams(request.postData() ?? "").get("ticket"),
          httpStatus: status,
          response: json.response,
        });
        auth.sessionId = result.sessionId;
        requireThat(
          result.complete && result.sessionId,
          "Owned complete sign-in response unavailable",
        );
        auth.durableSessionId = result.sessionId;
      }
      if (delivery) accounting.authRespond(delivery, status);
      if (delivery) lifecycle?.phase("accounted");
      phase = "fulfill";
      lifecycle?.phase("fulfill");
      await route.fulfill({ response });
      lifecycle?.complete();
    } catch (error) {
      lifecycle?.fail(error);
      diagnostic({
        kind: "owned-http-handler-error",
        ...endpoint,
        phase,
        status: responseStatus,
        errorType: [
          "TimeoutError",
          "AbortError",
          "TypeError",
          "Error",
        ].includes(error?.name)
          ? error.name
          : "OtherError",
        deliverySequence: delivery
          ? accounting.state.authDeliveries.indexOf(delivery) + 1
          : null,
        responseComplete: delivery?.status === "responded",
        fulfilled: false,
      });
      if (write)
        accounting.uncertain(
          "Auth delivery/response or redirect could not be fully accounted",
        );
      accounting.refuse("HTTP response or redirect refused");
      await route
        .abort()
        .catch(() => accounting.uncertain("HTTP abort failed"));
    }
  };
  await context.route("**/*", (route) =>
    authDrain ? authDrain.track(() => handleHttp(route)) : handleHttp(route),
  );
  await context.routeWebSocket(/.*/, (ws) => {
    const target = new URL(ws.url());
    if (
      !["127.0.0.1", "localhost"].includes(target.hostname) ||
      target.port !== "3370" ||
      !/^\/api\/[^/]+\/sync$/.test(target.pathname)
    ) {
      accounting.refuse("Unapproved WebSocket transport");
      void ws.close().catch(() => accounting.uncertain("Socket close failed"));
      return;
    }
    const socket = nextSocketId();
    const simulation = createCaptureReadFault(readFault, diagnostic);
    const server = ws.connectToServer();
    let closed = false;
    const close = (other) => {
      if (closed) return;
      closed = true;
      accounting.disconnect(socket);
      unsentProductSave?.close();
      void other
        .close()
        .catch(() => accounting.uncertain("Socket close failed"));
    };
    ws.onClose(() => close(server));
    server.onClose(() => close(ws));
    ws.onMessage((raw) => {
      try {
        const message = JSON.parse(String(raw));
        const kind = frameKind(message);
        if (kind === "read") {
          if (simulation?.client(message, kind) === "close-read") {
            close(server);
            void ws
              .close()
              .catch(() => accounting.uncertain("Socket close failed"));
            return;
          }
          return server.send(raw);
        }
        if (kind === "mutation" && unsentProductSave) {
          // Dedicated offline-proposed hold: never expose server.send.
          void unsentProductSave
            .intercept({
              message,
              isLive: () => !closed,
              replyFailure: async (response) => {
                requireThat(
                  !closed &&
                    response.success === false &&
                    !accounting.state.refusals.length &&
                    !accounting.state.uncertainties.length &&
                    !accounting.state.authFrozen &&
                    !accounting.state.transportsClosed,
                  "Unsent cancellation no longer safe",
                );
                ws.send(JSON.stringify(response));
              },
            })
            .catch(() => {
              accounting.refuse("Unsent interception refused");
              close(server);
              void ws
                .close()
                .catch(() => accounting.uncertain("Socket close failed"));
            });
          return;
        }
        if (kind === "mutation" && onMutation)
          return onMutation({
            socket,
            message,
            isLive: () => !closed,
            send: () => {
              requireThat(
                !closed &&
                  !accounting.state.refusals.length &&
                  !accounting.state.uncertainties.length &&
                  !accounting.state.transportsClosed,
                "Socket delivery no longer safe",
              );
              server.send(raw);
            },
          });
        throw Error("Unapproved socket action/mutation/frame");
      } catch (error) {
        accounting.refuse(
          error instanceof SyntaxError
            ? "Malformed socket frame"
            : error.message,
        );
        close(server);
        void ws
          .close()
          .catch(() => accounting.uncertain("Socket close failed"));
      }
    });
    server.onMessage((raw) => {
      try {
        const message = JSON.parse(String(raw));
        if (message.type === "MutationResponse")
          accounting.respond(socket, message);
        if (message.type === "ActionResponse")
          accounting.uncertain("Unexpected action response");
        if (simulation && message.type === "Transition") {
          ws.send(JSON.stringify(simulation.server(message)));
          return;
        }
      } catch {
        accounting.uncertain("Unparseable backend frame");
      }
      ws.send(raw);
    });
  });
}

// Do not expose a raw browser to runner callbacks. Every page/popup inherits
// both routes, registered before the caller can create its first page.
export async function createFencedContext(browser, options, contexts, fence) {
  const context = await browser.newContext({
    ...options,
    serviceWorkers: "block",
  });
  contexts.push(context);
  await installContextFence(context, fence);
  return context;
}
