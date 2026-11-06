// Pure fixture safety rules. No environment, authentication, browser or network.
import { isDeepStrictEqual } from "node:util";
export const CREATE = "finishedGoods/jobScanLocations:create";
export const COMPLETE =
  "storageLayouts/namedLayout:completeNamedLocationLayout";
export const VARIANTS = ["th-mobile", "th-desktop", "en-mobile", "en-desktop"];
const normalizePath = (path) =>
  typeof path === "string" ? path.replace(".js:", ":") : "";
const readFrame = (message) =>
  ["Connect", "ModifyQuerySet", "Event"].includes(message?.type) ||
  (message?.type === "Authenticate" &&
    ["User", "None"].includes(message.tokenType));
const onlyKeys = (object, keys) =>
  object &&
  typeof object === "object" &&
  isDeepStrictEqual(Object.keys(object).sort(), [...keys].sort());

export function validateWindow(window, now = Date.now()) {
  if (
    window?.status !== "OPEN" ||
    window.stage !== 4 ||
    window.purpose !== "registered-location-capture" ||
    typeof window.snapshotId !== "string" ||
    !window.snapshotId.trim() ||
    !Number.isFinite(Date.parse(window.expiresAt)) ||
    Date.parse(window.expiresAt) <= now
  )
    throw Error(
      "A current root-owned registered-location snapshot window is required",
    );
  const p = window.creation;
  if (
    !onlyKeys(p, [
      "warehouseId",
      "requestId",
      "code",
      "name",
      "buildingId",
      "floorId",
    ]) ||
    Object.values(p).some((v) => typeof v !== "string" || !v.trim()) ||
    !/^UI-S4-REG-\d{8}-[A-F0-9]{8}$/.test(p.code) ||
    !/^ui-s4-registration-[a-f0-9-]{36}$/.test(p.requestId) ||
    window.expectedBuildingCode !== "PAGINATION-0001" ||
    window.expectedFloorNumber !== 1
  )
    throw Error(
      "Window must approve one exact marked creation payload and parent profile",
    );
  return structuredClone(window);
}

export function correlateTarget(target, creation, building, floor, locationId) {
  // The target API deliberately exposes floorNumber, never floorId.
  if (
    !target?.found ||
    !target.layoutPending ||
    target.locationId !== locationId ||
    target.code !== creation.code ||
    target.buildingId !== creation.buildingId ||
    building.buildingId !== creation.buildingId ||
    building.warehouseId !== creation.warehouseId ||
    building.status !== "ACTIVE" ||
    floor.floorId !== creation.floorId ||
    floor.floorNumber !== target.floorNumber ||
    floor.floorNumber !== 1 ||
    target.version !== 1
  )
    throw Error(
      "Created registration does not correlate with the freshly validated exact building/floor",
    );
}

export function registrationGuard(creation) {
  const approved = structuredClone(creation);
  const state = {
    creationAttempts: 0,
    creationDisarmed: false,
    creationTransportSettled: false,
    creationAcknowledged: false,
    deliveredIds: [],
    held: [],
    violations: [],
    uncertain: false,
    forwardedBrowserWrites: 0,
    forwardedReadFrames: 0,
  };
  const violate = (reason) => {
    state.creationDisarmed = true;
    state.violations.push(reason);
    return { forward: false, reason };
  };
  return {
    state,
    deny: violate,
    claimCreation(path, args) {
      if (
        state.creationDisarmed ||
        state.uncertain ||
        state.violations.length ||
        normalizePath(path) !== CREATE ||
        !isDeepStrictEqual(args, approved) ||
        state.creationAttempts !== 0
      ) {
        violate("Unapproved or repeated creation transport");
        throw Error("Creation transport rejected");
      }
      state.creationAttempts = 1;
    },
    assertCreationDelivery() {
      if (
        state.creationAttempts !== 1 ||
        state.creationDisarmed ||
        state.uncertain ||
        state.violations.length
      ) {
        violate("Creation disarmed before the fetch delivery boundary");
        throw Error("Creation delivery disarmed");
      }
    },
    acknowledgeCreation(outcome) {
      if (state.creationAttempts !== 1 || state.creationAcknowledged) {
        state.uncertain = true;
        throw Error("Unexpected creation acknowledgement");
      }
      state.creationTransportSettled = true;
      const id =
        outcome?.ok && outcome.value?.written
          ? outcome.value.documentId
          : undefined;
      if (typeof id !== "string" || !id) {
        state.uncertain = true;
        throw Error(
          "Creation acknowledgement did not identify exactly one delivered record",
        );
      }
      if (state.deliveredIds.length && !state.deliveredIds.includes(id)) {
        state.uncertain = true;
        throw Error("Creation acknowledgement identity changed");
      }
      state.deliveredIds = [id];
      state.creationAcknowledged = true;
      return id;
    },
    creationFailed() {
      state.creationDisarmed = true;
      state.creationTransportSettled = true;
      // A timeout/network failure is never proof that no row was delivered.
      state.uncertain ||= state.creationAttempts > 0;
    },
    observeResolvedId(id) {
      if (
        typeof id !== "string" ||
        !id ||
        state.deliveredIds.length !== 1 ||
        state.deliveredIds[0] !== id
      ) {
        state.uncertain = true;
        throw Error(
          "Resolved marker does not match the acknowledged delivered ID",
        );
      }
      // Read convergence never clears prior transport uncertainty.
    },
    websocket(raw, variant, expected) {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        return violate("Malformed websocket frame blocked");
      }
      if (readFrame(message)) return { forward: true };
      if (message?.type !== "Mutation")
        return violate("Non-query websocket command blocked");
      const args =
        Array.isArray(message.args) && message.args.length === 1
          ? message.args[0]
          : undefined;
      if (
        !VARIANTS.includes(variant) ||
        !expected ||
        normalizePath(message.udfPath) !== COMPLETE ||
        message.componentPath ||
        !args ||
        typeof args.requestId !== "string" ||
        !args.requestId.trim() ||
        args.requestId.length > 200
      )
        return violate("Unexpected browser mutation blocked");
      const { requestId, ...payload } = args;
      if (
        !isDeepStrictEqual(payload, expected) ||
        state.deliveredIds.length !== 1 ||
        payload.locationId !== state.deliveredIds[0] ||
        state.held.some((h) => h.variant === variant)
      )
        return violate("Mismatched or repeated completion command blocked");
      state.held.push({
        variant,
        path: COMPLETE,
        command: structuredClone(args),
        transportRequestId: message.requestId,
      });
      return { forward: false, held: true }; // No release callback exists.
    },
    forwardReadFrame(raw, send) {
      let message;
      try {
        message = JSON.parse(String(raw));
      } catch {
        violate("Malformed forwarded frame blocked");
        throw Error("Malformed forwarded frame rejected");
      }
      if (!readFrame(message)) {
        violate(
          "Write reached the read-only forwarding boundary and was blocked",
        );
        throw Error("Only read/auth protocol frames may reach the server");
      }
      send(raw);
      state.forwardedReadFrames++;
    },
    browserHttp(method, url, backendOrigin, clerkOrigin) {
      let target;
      try {
        target = new URL(url);
      } catch {
        violate("Malformed browser URL blocked");
        return false;
      }
      if (target.origin === backendOrigin) {
        if (method === "POST" && target.pathname === "/api/query") return true;
        violate("Non-query backend HTTP request blocked");
        return false;
      }
      if (["GET", "HEAD", "OPTIONS"].includes(method)) return true;
      if (
        target.origin === clerkOrigin &&
        target.hostname.endsWith(".clerk.accounts.dev")
      )
        return true;
      violate(
        "Browser HTTP write outside the TEST auth/query allowlist blocked",
      );
      return false;
    },
    assessDrain({
      contextsClosed,
      sessionRevoked,
      browserClosed,
      inFlightHttp,
    }) {
      const variants = state.held.map((h) => h.variant).sort();
      const safe =
        contextsClosed &&
        sessionRevoked &&
        browserClosed &&
        inFlightHttp === 0 &&
        state.creationAttempts === 1 &&
        state.creationAcknowledged &&
        state.creationTransportSettled &&
        state.deliveredIds.length === 1 &&
        !state.uncertain &&
        !state.violations.length &&
        state.forwardedBrowserWrites === 0 &&
        isDeepStrictEqual(variants, [...VARIANTS].sort());
      return {
        transportDrained: safe,
        requiresRootRestore: true,
        quarantine: !safe,
      };
    },
  };
}
