import { Fragment } from "react";
import { Sign } from "@/components/signs/Sign";
import type { SignCompany, SignCustomer } from "./signRecords";

export const SIGN_TILE =
  "flex min-h-touch w-full min-w-0 flex-col items-center gap-1 rounded-md px-1 py-2 text-center text-xs leading-4";

/** A customer as on the factory's wall: the round sticker above its name. */
export function SignFace({
  customer: { name, colour },
  company,
}: {
  readonly customer: Pick<SignCustomer, "name" | "colour">;
  /** Nobody has a colour without one. */
  readonly company: Pick<SignCompany, "code" | "name" | "colour"> | undefined;
}) {
  return (
    <>
      {colour === undefined || !company ? (
        <span
          aria-hidden="true"
          className="size-10 rounded-full border-2 border-dashed border-border-strong"
        />
      ) : (
        <Sign
          kind="customer"
          colour={colour}
          company={company}
          size={40}
          decorative
        />
      )}
      {/* A part between spaces stays whole unless it is wider than the tile:
          the browser's Thai dictionary cuts words it does not know. */}
      <span className="line-clamp-2 w-full wrap-break-word">
        {name.split(" ").map((part, index) => (
          <Fragment key={index}>
            {index ? " " : null}
            <span className="inline-block max-w-full">{part}</span>
          </Fragment>
        ))}
      </span>
    </>
  );
}
