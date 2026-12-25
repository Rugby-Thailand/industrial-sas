import {
  RouteMessages,
  type RouteMessagesLayoutProps,
} from "@/i18n/RouteMessages";

export default function StorageMapLayout({
  children,
  params,
}: RouteMessagesLayoutProps) {
  return (
    <RouteMessages scope="(desktop)/storage-map" params={params}>
      {children}
    </RouteMessages>
  );
}
