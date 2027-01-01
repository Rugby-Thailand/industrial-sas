import { setRequestLocale } from "next-intl/server";

import { CustomerWorkspace } from "@/features/customers/CustomerWorkspace";
import { CustomerCreditLimit } from "@/features/sales/CreditLimit";

export default async function CustomerPage({
  params,
}: {
  readonly params: Promise<{ locale: string; customerId: string }>;
}) {
  const { locale, customerId } = await params;
  setRequestLocale(locale);
  return (
    <CustomerWorkspace
      customerId={customerId}
      creditLimit={<CustomerCreditLimit customerId={customerId} />}
    />
  );
}
