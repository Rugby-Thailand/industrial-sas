import {
  parseTicketDate,
  ticketDateStatus,
} from "../model/finishedGoods/ticketDates";
import { numberKey } from "../model/stock/packJobs";

type TicketText = {
  readonly factoryOrder?: string | undefined;
  readonly deliveryDate?: string | undefined;
  readonly manufacturingDate?: string | undefined;
};

function readDate(text: string | undefined, scannedAt: number) {
  const parsed = parseTicketDate(text, scannedAt);
  return {
    status: ticketDateStatus(parsed),
    date: "date" in parsed ? parsed.date : undefined,
  };
}

/**
 * `fields` written to a job scan, plus what the scan holds afterwards that is
 * read from its text: the job number as numbers are compared, and the parsed
 * ticket dates. Every save and correction goes through here. A date the write
 * leaves out keeps `scan`'s text, and both are read against the scan's own
 * time. A date that is no longer readable clears its `…On`.
 */
export function withReadText<Fields extends TicketText>(
  fields: Fields,
  scan: TicketText & { readonly createdAt: number },
) {
  const next: TicketText = { ...scan, ...fields };
  const delivery = readDate(next.deliveryDate, scan.createdAt);
  const manufacturing = readDate(next.manufacturingDate, scan.createdAt);
  return {
    ...fields,
    ...(fields.factoryOrder === undefined
      ? {}
      : { numberKey: numberKey(fields.factoryOrder) }),
    deliveryDateStatus: delivery.status,
    deliveryOn: delivery.date,
    manufacturingDateStatus: manufacturing.status,
    manufacturedOn: manufacturing.date,
  };
}
