import { Mail, Phone } from "lucide-react";
import type { ReactNode } from "react";
import { mailtoHref, telHref } from "@/lib/contactLinks";
import { cn } from "@/lib/utils";

interface ContactProps {
  readonly value: string;
  /** Text only, for a table cell or a line of facts. */
  readonly plain?: boolean;
  readonly className?: string;
}

function Contact({
  href,
  icon,
  value,
  plain = false,
  className,
}: ContactProps & {
  readonly href: string | undefined;
  readonly icon: ReactNode;
}) {
  const text = <span className="min-w-0 wrap-anywhere">{value}</span>;
  const look = cn(
    "inline-flex max-w-full min-w-0 items-center gap-2 text-sm",
    href === undefined
      ? "text-text [&_svg]:text-muted"
      : "text-link underline-offset-4 focus-ring hover:underline",
    // Drawn as text; a phone still gets a full-height tap area.
    !plain && "min-h-touch dense:min-h-0",
    "[&_svg]:size-4 [&_svg]:shrink-0",
    className,
  );
  const body = (
    <>
      {plain ? null : icon}
      {text}
    </>
  );
  return href === undefined ? (
    <span className={look}>{body}</span>
  ) : (
    <a href={href} className={look}>
      {body}
    </a>
  );
}

/**
 * A phone number that dials. An extension (“ต่อ 89”) or a label is shown and
 * never dialled; text without a number in it stays text.
 */
export function PhoneLink(props: ContactProps) {
  return (
    <Contact
      {...props}
      href={telHref(props.value)}
      icon={<Phone aria-hidden="true" />}
    />
  );
}

/** An email address that opens a new message. */
export function EmailLink(props: ContactProps) {
  return (
    <Contact
      {...props}
      href={mailtoHref(props.value)}
      icon={<Mail aria-hidden="true" />}
    />
  );
}
