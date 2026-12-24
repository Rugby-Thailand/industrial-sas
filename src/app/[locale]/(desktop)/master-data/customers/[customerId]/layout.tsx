import {
  RouteMessages,
  type RouteMessagesLayoutProps,
} from "@/i18n/RouteMessages";

export default function CustomerDetailLayout(props: RouteMessagesLayoutProps) {
  return (
    <RouteMessages
      scope="(desktop)/master-data/customers/[customerId]"
      {...props}
    />
  );
}
