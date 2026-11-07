// Network-free fixture boundaries only. Product/Packing/guard code stays real.
import {
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { getFunctionName } from "convex/server";
const setup = () =>
  (
    globalThis as typeof globalThis & {
      __s3Fixture: {
        userId: string;
        warehouseId: string;
        product: Record<string, unknown>;
        pending?: (name: string, args: unknown) => Promise<unknown>;
      };
    }
  ).__s3Fixture;
export function useDraftKey(scope: string) {
  return `${scope}:${setup().userId}`;
}
export function useCanManage() {
  return true;
}
export function QueryGate({
  children,
}: {
  children: (warehouse: string) => ReactNode;
}) {
  return children(setup().warehouseId);
}
const subscribe = (listener: () => void) => {
  addEventListener("popstate", listener);
  addEventListener("app-query-state", listener);
  return () => {
    removeEventListener("popstate", listener);
    removeEventListener("app-query-state", listener);
  };
};
export function usePathname() {
  return useSyncExternalStore(subscribe, () => location.pathname);
}
export function useSearchParams() {
  return new URLSearchParams(
    useSyncExternalStore(subscribe, () => location.search),
  );
}
export function useParams() {
  return { locale: location.pathname.split("/")[1] };
}
const navigate = (url: string, kind: "pushState" | "replaceState") => {
  history[kind](
    {},
    "",
    /^\/(th|en)(\/|$)/.test(url)
      ? url
      : `/${location.pathname.split("/")[1]}${url}`,
  );
  dispatchEvent(new Event("app-query-state"));
};
export function useRouter() {
  return {
    push: (url: string) => navigate(url, "pushState"),
    replace: (url: string) => navigate(url, "replaceState"),
    back: () => history.back(),
    forward: () => history.forward(),
    refresh: () => location.reload(),
    prefetch: () => {},
  };
}
export function Link({ href, onClick, ...props }: ComponentProps<"a">) {
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented && href) {
          event.preventDefault();
          navigate(href, "pushState");
        }
      }}
    />
  );
}
export function useQuery(
  ref: Parameters<typeof getFunctionName>[0],
  args: unknown,
) {
  if (args === "skip") return undefined;
  const name = getFunctionName(ref);
  if (name === "finishedGoods/workflow:getProduct")
    return { ok: true, value: setup().product, requestId: "fake-read" };
  return undefined;
}
export function useMutation(ref: Parameters<typeof getFunctionName>[0]) {
  const call = (args: unknown) => {
    const pending = setup().pending;
    if (!pending) throw Error("Fixture refuses every business write");
    return pending(getFunctionName(ref), args);
  };
  return Object.assign(call, { withOptimisticUpdate: () => call });
}
export function useConvexAuth() {
  return { isLoading: false, isAuthenticated: true };
}
export function usePaginatedQuery() {
  throw Error("Unplanned fixture pagination");
}
