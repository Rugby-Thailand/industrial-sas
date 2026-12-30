/** A finished bay. The text alongside it still says what was counted. */
export function ClearBay() {
  return (
    <svg
      viewBox="0 0 128 76"
      className="mx-auto h-20 text-muted"
      fill="none"
      aria-hidden="true"
      strokeWidth="2"
      strokeLinejoin="round"
    >
      <path d="M6 58 59 35 122 53 69 75Z" fill="var(--plan-floor)" />
      <path
        d="M18 58V23L52 7 89 20V57L53 70Z"
        fill="var(--plan-panel)"
        stroke="var(--plan-wall)"
      />
      <path
        d="M18 23 53 36 89 20 52 7Z"
        fill="var(--plan-grid)"
        stroke="var(--plan-wall)"
      />
      <path
        d="M53 36V70M25 61V36L46 44V68M25 43 46 51M25 51 46 59"
        stroke="var(--plan-wall)"
      />
      <circle
        cx="89"
        cy="44"
        r="21"
        fill="var(--plan-occupied)"
        stroke="var(--plan-stored)"
      />
      <path
        className="bay-check"
        pathLength="1"
        d="m79 44 7 7 14-16"
        stroke="var(--plan-occupied-border)"
        strokeWidth="4"
        strokeLinecap="round"
      />
    </svg>
  );
}
