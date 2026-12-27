/**
 * A page on a phone under the deck: the signal goes and comes back, a scan
 * that is kept outlives the page, and the app sends it from the layout. Use it
 * with `live-convex`, whose `signal()` the writes of a test wait for.
 */
import { act } from "@testing-library/react";
import { useSyncExternalStore, type ReactNode } from "react";

import { KeptScansGate } from "@/app/[locale]/(desktop)/KeptScansGate";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { ConnectionNotice } from "@/components/shell/ConnectionNotice";
import { useKeptNotice } from "@/components/shell/useKeptNotice";
import { ConnectionStallContext } from "@/components/system/connectionStall";
import { ScanOwnerContext } from "@/components/system/keptScans";
import { numbers, pending, refusals } from "@/features/pallets/kept/memory";
import type { ScanOwner } from "@/lib/browser/scanOutbox";

import { renderWithIntl } from "./intl-render";
import { setSignal } from "./live-convex";

export const NOK: ScanOwner = { organizationId: "org-a", userId: "user-nok" };
export const DAO: ScanOwner = { organizationId: "org-a", userId: "user-dao" };

let state: { readonly owner: ScanOwner | null; readonly off: boolean };
const listeners = new Set<() => void>();
const set = (next: Partial<typeof state>) => {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
};
const usePhone = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );

/** Before each test. */
export function newPhone() {
  state = { owner: NOK, off: false };
  setSignal(true);
  forget();
}
/** What a reload or another tab does not know any more. */
export function forget() {
  numbers.clear();
  pending.clear();
  refusals.clear();
}

/** The signal goes, and the shell has noticed. */
export const signalGoes = () =>
  act(async () => {
    setSignal(false);
    set({ off: true });
  });
/** The signal goes, and the shell has not noticed yet. */
export const signalGoesQuietly = () => setSignal(false);
export const shellNotices = () => act(async () => set({ off: true }));
export const signalReturns = () =>
  act(async () => {
    setSignal(true);
    set({ off: false });
  });
export const someoneSignsIn = (owner: ScanOwner | null) =>
  act(async () => set({ owner }));

function Phone({ children }: { readonly children: ReactNode }) {
  const { owner, off } = usePhone();
  return (
    <ConnectionStallContext value={off ? "dropped" : null}>
      <ScanOwnerContext value={owner}>
        <NavigationGuardProvider>
          <Strip />
          {children}
          <KeptScansGate />
        </NavigationGuardProvider>
      </ScanOwnerContext>
    </ConnectionStallContext>
  );
}
const Strip = () => <ConnectionNotice instead={useKeptNotice()} />;

export const showOnPhone = (page: ReactNode) =>
  renderWithIntl(<Phone>{page}</Phone>, { locale: "en", workspace: false });
