import { useSyncExternalStore, type ComponentType } from "react";

/**
 * The two People routes as the app has them, picked by the address: the list,
 * and one person's page. The screens come from the test, so a test that loads
 * them again after `vi.resetModules` can pass its own.
 */
export function PeopleRoutes({
  List,
  Person,
}: {
  readonly List: ComponentType;
  readonly Person: ComponentType<{ readonly employeeId: string }>;
}) {
  const path = useSyncExternalStore(
    (listener) => {
      window.addEventListener("app-query-state", listener);
      window.addEventListener("popstate", listener);
      return () => {
        window.removeEventListener("app-query-state", listener);
        window.removeEventListener("popstate", listener);
      };
    },
    () => window.location.pathname,
  );
  const id = /\/hr\/employees\/([^/]+)$/.exec(path)?.[1];
  return (
    <main>
      {id === undefined ? <List /> : <Person key={id} employeeId={id} />}
    </main>
  );
}
