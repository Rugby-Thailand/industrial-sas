"use client";
import { usePathname as useRawPathname } from "next/navigation";
import { usePathname } from "@/i18n/navigation";
import { HomeFixtureShell } from "./homeFixture";
import {
  CatalogueWorkspaceContext,
  StoreWorkspaceContext,
  StoreWorkspaceProvider,
} from "./storageWorkspaceStub";
import { useEffect, useState, type ReactNode } from "react";
import { NavigationGuardProvider } from "@/components/navigation/NavigationGuardProvider";
import { EnvironmentProvider } from "@/components/providers/EnvironmentProvider";
import { resolveAppEnvironment } from "@/lib/environment";
import {
  NavigationContent,
  NavigationProgressProvider,
} from "@/components/system/NavigationProgress";

// Synthetic configuration only: the stubs above answer every identity and
// backend read, so nothing is contacted.
const signedInEnvironment = resolveAppEnvironment({
  convexUrl: "https://fixture.invalid",
  clerkPublishableKey: "pk_test_Zm9vLWJhci0xMy5jbGVyay5hY2NvdW50cy5kZXYk",
});
const publicEnvironment = resolveAppEnvironment({});

export function Shell({ children }: { readonly children: ReactNode }) {
  const pathname = usePathname();
  // A not-found render may not know its locale here; read the raw segment.
  const unknown = /^\/[a-z]{2}\/(fixture-unknown(?:-public)?)\//.exec(
    useRawPathname(),
  )?.[1];
  const [ready, setReady] = useState(false);
  // A rendered heading can still be server HTML. Publish readiness in a
  // subsequent commit, after the initial passive effects attach Next's native
  // history listeners, before tests issue Back on a freshly reloaded document.
  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (mounted) setReady(true);
    });
    return () => {
      mounted = false;
    };
  }, []);
  const marker = (
    <span hidden data-testid="navigation-ready" data-ready={ready} />
  );
  // The app renders an unknown address outside its shell, so these do too.
  if (unknown)
    return (
      <EnvironmentProvider
        environment={
          unknown === "fixture-unknown-public"
            ? publicEnvironment
            : signedInEnvironment
        }
      >
        {marker}
        {children}
      </EnvironmentProvider>
    );
  const storageFailure =
    pathname === "/master-data/storage-layouts/fixture-failure";
  // Warehouse-scope fixtures run the real provider and warehouse store.
  if (
    pathname === "/finished-goods" ||
    pathname === "/finished-goods/fixture-scope-task" ||
    pathname === "/master-data/customers/fixture-scope"
  ) {
    return (
      <StoreWorkspaceContext.Provider value={true}>
        <StoreWorkspaceProvider>
          <HomeFixtureShell>
            {marker}
            {children}
          </HomeFixtureShell>
        </StoreWorkspaceProvider>
      </StoreWorkspaceContext.Provider>
    );
  }
  if (
    pathname === "/dashboard" ||
    pathname === "/master-data/customers/new" ||
    pathname === "/master-data/storage-layouts" ||
    pathname === "/master-data/storage-layouts/fixture-building" ||
    pathname === "/finished-goods/batches/fixture-packing" ||
    pathname === "/finished-goods/batches/fixture-packing-locked" ||
    pathname === "/finished-goods/batches/fixture-packing-locked/labels" ||
    pathname === "/finished-goods/batches/fixture-intake-batch/labels" ||
    pathname === "/finished-goods/packages/scan" ||
    pathname === "/finished-goods/pallets/fixture-intake-stored" ||
    pathname === "/finished-goods/pallets/fixture-intake-next/storage" ||
    pathname === "/hr/notifications" ||
    storageFailure
  ) {
    return (
      <CatalogueWorkspaceContext.Provider value={storageFailure}>
        <HomeFixtureShell>
          {marker}
          {children}
        </HomeFixtureShell>
      </CatalogueWorkspaceContext.Provider>
    );
  }
  // Match Pattern: progress/tracker outside the guard, with content inside it.
  return (
    <NavigationProgressProvider>
      <NavigationGuardProvider>
        <NavigationContent>
          <div className="navigation-fixture">
            {marker}
            {children}
          </div>
        </NavigationContent>
      </NavigationGuardProvider>
    </NavigationProgressProvider>
  );
}
