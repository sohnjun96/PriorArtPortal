const groupSize = 10;

type PagerProps = {
  label: string;
  page: number;
  pages: number;
  onChange: (page: number) => void;
};

// Detail tables already have a filtered total in the report. Only a full page can have a successor.
export function detailPages(total: number, result: { page: number; items: unknown[]; hasMore: boolean }) {
  return result.hasMore ? Math.max(result.page + 1, Math.ceil(total / result.items.length)) : result.page;
}

export function Pager({ label, page, pages, onChange }: PagerProps) {
  if (pages <= 1 && page === 1) return null;
  const last = Math.max(1, pages);
  const start = Math.floor((Math.min(page, last) - 1) / groupSize) * groupSize + 1;
  const end = Math.min(start + groupSize - 1, last);
  return <nav className="pp-pager" aria-label={label + ' 페이지'}>
    {start > 1 && <button type="button" className="pp-page-step" title={start - 1 + '페이지로 이동'}
      onClick={() => onChange(start - 1)}><span className="pp-chevron" aria-hidden="true" />이전</button>}
    <div className="pp-page-numbers">
      {Array.from({ length: end - start + 1 }, (_, i) => start + i).map(n =>
        <button type="button" key={n} aria-label={n + '페이지'} aria-current={page === n ? 'page' : undefined}
          disabled={page === n} onClick={() => onChange(n)}>{n}</button>)}
    </div>
    {end < pages && <button type="button" className="pp-page-step" title={end + 1 + '페이지로 이동'}
      onClick={() => onChange(end + 1)}>다음<span className="pp-chevron pp-chevron-right" aria-hidden="true" /></button>}
  </nav>;
}
