import type { ReactNode } from "react";

/** A titled section of a page, usually holding one table or its empty line. */
export function Block({ id, title, count, note, children }: { id: string; title: string; count?: number; note?: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="em-table-block">
      <div className="em-row">
        <h2 id={id} className="em-heading-s em-thai">
          {title}
        </h2>
        {count !== undefined && <span className="em-badge em-badge--neutral">{count}</span>}
        {note !== undefined && <span className="em-caption em-subtle">{note}</span>}
      </div>
      {children}
    </section>
  );
}

/** A table named by its block's heading. Cells carry `data-label` so the phone layout can stack each row. */
export function Table({ labelledBy, heads, children }: { labelledBy: string; heads: string[]; children: ReactNode }) {
  return (
    <div className="em-table-wrap">
      <table className="em-table em-table--plain em-table--stack" aria-labelledby={labelledBy}>
        <thead>
          <tr>
            {heads.map((head) => (
              <th key={head} scope="col">
                {head}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
