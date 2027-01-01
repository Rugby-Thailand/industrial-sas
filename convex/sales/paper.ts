/** The names on the paper: ours, the customer's, and who worked on it. */
import type { Doc } from "../_generated/dataModel";
import { companyProfile } from "../hr";
import { realName } from "../lib/identityWebhook";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addressLines } from "../model/customers/places";
import { readDocuments } from "./fileRows";
import type { Quotation, Version } from "./shared";
import { defined } from "./common";

type Paper = NonNullable<Version["paper"]>;

const address = (company: Doc<"hrCompanyProfiles">, line: string) =>
  [line, company.subDistrict, company.district, company.province]
    .filter(Boolean)
    .join(" ")
    .concat(` ${company.postcode}`)
    .trim();

/** Our name and the customer's, as every paper of Sales prints them. */
export async function paperParties(
  ctx: TenantFunctionContext,
  customerId: Quotation["customerId"],
): Promise<Pick<Paper, "company" | "customer">> {
  const [company, customer] = await Promise.all([
    companyProfile(ctx),
    ctx.tenantDb.get<Doc<"customers">>("customers", customerId),
  ]);
  if (customer === null) throw new Error("A paper has no customer");
  const place = customer.deliveryAddress;
  return {
    company:
      company &&
      defined({
        name: company.name,
        nameEn: company.nameEn,
        taxId: company.taxId,
        address: address(company, company.address),
        addressEn: company.addressEn,
        phone: company.phone,
        fax: company.fax,
      }),
    customer: defined({
      name: customer.name,
      legalNameTh: customer.legalNameTh,
      legalNameEn: customer.legalNameEn,
      taxId: customer.taxId,
      branchCode:
        customer.establishment &&
        (customer.establishment.kind === "BRANCH"
          ? customer.establishment.code
          : null),
      address: place && (addressLines(place).join(" ") || undefined),
      addressName: place?.label,
      contact: customer.contact?.name,
    }),
  };
}

/** Who of us is on a paper: a name, or nobody. Never an email address. */
export const nameOnPaper = async (ctx: TenantFunctionContext, userId: string) =>
  realName(await ctx.members.displayName(userId));

/** As it stands now; sending keeps it with the version. */
export async function buildPaper(
  ctx: TenantFunctionContext,
  quotation: Quotation,
): Promise<Paper> {
  const [parties, preparedBy, files] = await Promise.all([
    paperParties(ctx, quotation.customerId),
    quotation.priceUserId && nameOnPaper(ctx, quotation.priceUserId),
    readDocuments(ctx, quotation._id),
  ]);
  return defined({
    ...parties,
    preparedBy,
    files: files
      .filter(({ link }) => link.toCustomer)
      .map(({ document }) => ({
        documentId: document._id,
        title: document.title,
      })),
  });
}
