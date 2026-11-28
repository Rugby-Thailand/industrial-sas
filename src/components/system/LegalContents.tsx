/** In-page links work on the server-rendered legal documents without JavaScript. */
export function LegalContents({
  sections,
}: {
  readonly sections: readonly (readonly [id: string, label: string])[];
}) {
  return (
    <details className="rounded-md border border-border px-3">
      <summary className="min-h-touch cursor-pointer py-2 font-medium">
        On this page
      </summary>
      <ul className="pb-3">
        {sections.map(([id, label]) => (
          <li key={id}>
            <a href={`#${id}`}>{label}</a>
          </li>
        ))}
      </ul>
    </details>
  );
}
