import { cva } from "class-variance-authority";

/**
 * On a phone the button is drawn 40 px tall and still answers a tap over
 * 48 px: the area grows 5 px past each edge. A dense desktop needs none.
 */
const TAP_AREA =
  "relative after:absolute after:inset-x-0 after:-inset-y-[5px] after:content-[''] dense:after:hidden";

const DISABLED =
  "disabled:border-transparent disabled:bg-raised disabled:text-muted/55 aria-disabled:border-transparent aria-disabled:bg-raised aria-disabled:text-muted/55";

/** `pending` on Button: the action the person started keeps its blue. */
const PENDING =
  "data-pending:disabled:bg-selected data-pending:disabled:text-link data-pending:aria-disabled:bg-selected data-pending:aria-disabled:text-link";

/**
 * One solid button per view; the rest have a light edge or none, so they
 * don't read as input fields, whose edges are dark.
 */
export const buttonVariants = cva(
  `group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-colors select-none focus-ring active:not-aria-[haspopup]:not-aria-disabled:translate-y-px disabled:pointer-events-none aria-disabled:cursor-not-allowed aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 ${TAP_AREA}`,
  {
    variants: {
      variant: {
        default: `bg-primary text-primary-foreground hover:bg-primary-hover ${DISABLED} ${PENDING}`,
        success: `bg-success text-success-contrast hover:bg-success/90 ${DISABLED} ${PENDING}`,
        outline: `border-border-strong/40 bg-surface text-text hover:bg-raised aria-expanded:bg-raised ${DISABLED}`,
        /* Quiet: link ink for an action, plain ink for an option not chosen. */
        ghost:
          "text-link hover:bg-raised aria-expanded:bg-raised disabled:bg-transparent disabled:text-muted/55 aria-disabled:bg-transparent aria-disabled:text-muted/55 [&[aria-pressed=false]]:text-text",
        active: `bg-accent-surface text-link hover:bg-accent-surface aria-expanded:bg-accent-surface ${DISABLED}`,
        destructive: `border-border-strong/40 bg-surface text-destructive hover:border-destructive/60 hover:bg-danger-surface ${DISABLED}`,
        link: "text-link underline-offset-4 hover:underline disabled:text-muted/55 aria-disabled:text-muted/55",
      },
      /*
       * A phone draws 40 px (48 px inside `large-controls`: scanning is done
       * one-handed or in gloves). A dense desktop draws 32 px, and 28 px for
       * `sm`, the action that repeats in every row or card.
       */
      size: {
        /** Ordinary actions. */
        touch:
          "min-h-button min-w-button gap-1.5 px-3 py-1.5 dense:min-h-control dense:min-w-control dense:px-2.5 dense:py-1 dense:text-[0.8125rem] dense:[&_svg:not([class*='size-'])]:size-3.5",
        /** Actions that repeat in rows and cards. */
        sm: "min-h-button min-w-button gap-1.5 px-3 py-1.5 text-[0.8125rem] dense:min-h-row dense:min-w-row dense:px-2 dense:py-0.5 [&_svg:not([class*='size-'])]:size-3.5",
        /** Square icon-only action; IconButton supplies its accessible name. */
        icon: "min-h-button min-w-button dense:min-h-control dense:min-w-control",
      },
    },
    compoundVariants: [
      { variant: "ghost", size: "icon", className: "text-text" },
      {
        variant: "active",
        size: "icon",
        className:
          "bg-transparent hover:bg-transparent hover:text-link aria-expanded:bg-transparent aria-pressed:bg-transparent aria-pressed:text-link aria-pressed:hover:text-link disabled:bg-transparent aria-disabled:bg-transparent disabled:aria-pressed:text-muted/55 aria-disabled:aria-pressed:text-muted/55",
      },
      {
        variant: "ghost",
        size: "icon",
        className:
          "aria-pressed:border-transparent aria-pressed:bg-transparent aria-pressed:text-link aria-pressed:hover:bg-transparent aria-pressed:hover:text-link disabled:aria-pressed:text-muted/55 aria-disabled:aria-pressed:text-muted/55",
      },
    ],
    defaultVariants: {
      variant: "default",
      size: "touch",
    },
  },
);
