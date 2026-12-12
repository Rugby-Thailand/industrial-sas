import {
  parseTicketDate,
  ticketDateStatus,
} from "../model/finishedGoods/ticketDates";

type TicketDateText = {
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
 * `fields` written to a job scan, plus the parsed ticket dates the scan holds
 * afterwards. A date the write leaves out keeps `scan`'s text, and both are
 * read against the scan's own time, so every save and correction re-parses
 * them the same way. A date that is no longer readable clears its `…On`.
 */
export function withTicketDates<Fields extends TicketDateText>(
  fields: Fields,
  scan: TicketDateText & { readonly createdAt: number },
) {
  const next: TicketDateText = { ...scan, ...fields };
  const delivery = readDate(next.deliveryDate, scan.createdAt);
  const manufacturing = readDate(next.manufacturingDate, scan.createdAt);
  return {
    ...fields,
    deliveryDateStatus: delivery.status,
    deliveryOn: delivery.date,
    manufacturingDateStatus: manufacturing.status,
    manufacturedOn: manufacturing.date,
  };
}
