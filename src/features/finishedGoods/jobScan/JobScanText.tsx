/** Keep two audited Thai words intact without changing the approved copy. */
export function JobScanText({ children }: { children: string }) {
  return children.split(/(จำนวน|พาเลท)/u).map((part, index) =>
    part === "จำนวน" || part === "พาเลท" ? (
      <span key={index} className="whitespace-nowrap">
        {part}
      </span>
    ) : (
      part
    ),
  );
}
