/** The names on the paper: ours, the customer's, and who worked on it. */
import type { Doc } from "../_generated/dataModel";
import { companyProfile } from "../hr";
import type { TenantFunctionContext } from "../lib/tenantFunctions";
import { addressLines } from "../model/customers/places";
import { readDocuments } from "./fileRows";
import { defined, type Quotation, type Version } from "./shared";

type Paper = NonNullable<Version["paper"]>;

const address = (company: Doc<"hrCompanyProfiles">, line: string) =>
  [line, company.subDistrict, company.district, company.province]
    .filter(Boolean)
    .join(" ")
    .concat(` ${company.postcode}`)
    .trim();

/** As it stands now; sending keeps it with the version. */
export async function buildPaper(
  ctx: TenantFunctionContext,
  quotation: Quotation,
): Promise<Paper> {
  const [company, customer, preparedBy, files] = await Promise.all([
    companyProfile(ctx),
    ctx.tenantDb.get<Doc<"customers">>("customers", quotation.customerId),
    quotation.priceUserId && ctx.members.displayName(quotation.priceUserId),
    readDocuments(ctx, quotation._id),
  ]);
  if (customer === null) throw new Error("A quotation has no customer");
  const place = customer.deliveryAddress;
  return defined({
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
    preparedBy: preparedBy || undefined,
    files: files
      .filter(({ link }) => link.toCustomer)
      .map(({ document }) => ({
        documentId: document._id,
        title: document.title,
      })),
  });
}
