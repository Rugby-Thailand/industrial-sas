import {
  RouteMessages,
  type RouteMessagesLayoutProps,
} from "@/i18n/RouteMessages";

export default function CustomerLineLayout(props: RouteMessagesLayoutProps) {
  return (
    <RouteMessages scope="(desktop)/master-data/customers/line" {...props} />
  );
}
