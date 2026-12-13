/**
 * Status colours, defined once (docs/design/colors.md). StatusBadge draws a
 * pill from `edge`, `surface` and `ink`; StatusIcon draws its tile from
 * `surface` and `ink`, or a bare icon in `mark`; Tag uses `surface` and `ink`.
 */
export type StatusTone =
  "neutral" | "accent" | "success" | "warning" | "danger" | "pending" | "muted";

export const STATUS_TONES: Readonly<
  Record<
    StatusTone,
    {
      /** A pill's border. */
      readonly edge: string;
      /** A pill's or a tile's fill. */
      readonly surface: string;
      /** Text and icons on `surface`. */
      readonly ink: string;
      /** A bare icon or text on a card, without a fill. */
      readonly mark: string;
    }
  >
> = {
  neutral: {
    edge: "border-border-strong",
    surface: "bg-raised",
    ink: "text-text",
    mark: "text-text",
  },
  accent: {
    edge: "border-link",
    surface: "bg-selected",
    ink: "text-link",
    mark: "text-link",
  },
  success: {
    edge: "border-badge-success",
    surface: "bg-badge-success-surface",
    ink: "text-badge-success",
    mark: "text-success",
  },
  warning: {
    edge: "border-badge-warning",
    surface: "bg-badge-warning-surface",
    ink: "text-badge-warning",
    mark: "text-warning",
  },
  danger: {
    edge: "border-badge-danger",
    surface: "bg-badge-danger-surface",
    ink: "text-badge-danger",
    mark: "text-danger",
  },
  pending: {
    edge: "border-badge-pending",
    surface: "bg-badge-pending-surface",
    ink: "text-badge-pending",
    mark: "text-pending",
  },
  muted: {
    edge: "border-border-strong",
    surface: "bg-raised",
    ink: "text-muted",
    mark: "text-muted",
  },
};
