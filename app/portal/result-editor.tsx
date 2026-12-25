import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import AppIcon from '@/app/components/app-icon';
import { ReportMarkdown } from './report-reader';
import { normalizeLiteratureDocuments } from '@/app/lib/evaluation';
import { bibliographyFields, citationKey, citationText, hasStructuredData, normalizeCitation, type Citation } from '@/app/lib/portal/citations';
import { problem, usePortal } from './common';

function Editor({ title, label, changed, save, close, children, error }: {
  title: string; label: string; changed: boolean; save: () => void; close: () => void; children: ReactNode;
  error?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector<HTMLElement>('[data-first]')?.focus();
    return () => node.close();
  }, []);
  useEffect(() => {
    if (!changed) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed]);
  function cancel() {
    if (!changed || confirm('변경한 내용을 저장하지 않고 닫을까요?')) close();
  }
  return <dialog ref={dialog} className="pp-work-dialog pp-result-edit" aria-labelledby={id}
    onCancel={e => { e.preventDefault(); cancel(); }}>
    <header className="pp-head">
      <h2 id={id}>{title}</h2>
      <button type="button" aria-label="닫기" onClick={cancel}><AppIcon name="x" size={20} /></button>
    </header>
    <form onSubmit={e => { e.preventDefault(); save(); }}>
      <div className="pp-result-fields pp-stack">{children}</div>
      <footer>
        {error && <p className="pp-result-error" role="alert">{error}</p>}
        <div className="pp-row">
          <button type="button" onClick={cancel}>취소</button>
          <button className="pp-primary">{label}</button>
        </div>
      </footer>
    </form>
  </dialog>;
}

export function CitationEditor({ rank, entries, commit, close }: {
  rank: number; entries: Citation[]; commit: (next: Citation) => void; close: () => void;
}) {
  const original = entries[rank - 1];
  const [item, setItem] = useState<Citation>(() => {
    if (!original) return { rank, kind: 'patent', title: '' };
    if (original.kind === 'patent' && original.title === original.documentNumber) return { ...original, title: '' };
    return original;
  });
  const [claims, setClaims] = useState(original?.relatedClaims?.join(', ') || '');
  const [error, setError] = useState('');
  const [changed, setChanged] = useState(false);
  const patent = item.kind === 'patent';
  const legacy = original?.kind === 'npl' && original.bibliography && !hasStructuredData(original) &&
    original.bibliography !== citationText(original);
  function change(patch: Partial<Citation>) {
    setError(''); setChanged(true); setItem(current => ({ ...current, ...patch }));
  }
  function save() {
    try {
      const common = { kind: item.kind, url: item.url, reportMd: item.reportMd,
        relatedClaims: claims ? claims.split(',').map(Number) : undefined };
      const data: Record<string, unknown> = { ...common };
      if (patent) {
        data.documentNumber = item.documentNumber;
        if (item.documentNumber !== original?.documentNumber || !original) {
          normalizeLiteratureDocuments([{ kind: 'patent', number: item.documentNumber }]);
        }
        if (original?.kind === 'patent') {
          if (original.title !== original.documentNumber) data.title = item.title;
          data.publicationDate = item.publicationDate;
        }
      } else {
        data.title = item.title;
        if (legacy && item.bibliography?.trim()) {
          data.bibliography = item.bibliography;
          data.publicationDate = item.publicationDate;
        } else {
          for (const { key } of bibliographyFields) data[key] = item[key];
        }
      }
      const next = normalizeCitation(data, rank);
      if (entries.some(c => c.rank !== rank && citationKey(c) === citationKey(next)))
        throw new Error('목록에 같은 문헌이 있습니다.');
      commit(next);
    } catch (cause) { setError(problem(cause)); }
  }
  return <Editor title={original ? '문헌 ' + rank + ' 수정' : '문헌 추가'} label={original ? '변경 저장' : '목록에 추가'}
    close={close} save={save} changed={changed} error={error}>
    <div className="pp-reader-tabs pp-citation-kind" role="group" aria-label="문헌 종류">
      <button type="button" aria-pressed={patent} onClick={() => !patent && change({ kind: 'patent' })}>특허문헌</button>
      <button type="button" aria-pressed={!patent} onClick={() => patent && change({ kind: 'npl' })}>비특허문헌</button>
    </div>
    <div className="pp-source-fields">
      {patent ? <label>특허 문헌번호
        <input data-first="" required maxLength={60} value={item.documentNumber || ''} placeholder="KR20100001234A"
          onChange={e => change({ documentNumber: e.target.value })} />
      </label> : <label>논문명·문서 제목
        <input data-first="" required maxLength={600} value={item.title} onChange={e => change({ title: e.target.value })} />
      </label>}
    </div>
    <div className="pp-grid">
      <label><span>원문 URL <small>(선택)</small></span><input type="url" maxLength={2048} placeholder="https://" value={item.url || ''}
        onChange={e => change({ url: e.target.value })} /></label>
      <label><span>관련 청구항 <small>(선택)</small></span><input placeholder="1, 2, 3" pattern="[0-9]+(, *[0-9]+)*" value={claims}
        onChange={e => { setClaims(e.target.value); setChanged(true); setError(''); }} /></label>
    </div>
    {patent && original?.kind === 'patent' && original.title !== original.documentNumber &&
      <label>문헌명 (선택)<input maxLength={600} value={item.title} onChange={e => change({ title: e.target.value })} /></label>}
    {patent && original?.kind === 'patent' && original.publicationDate &&
      <label>공개일 (선택)<input type="date" value={item.publicationDate || ''} onChange={e => change({ publicationDate: e.target.value })} /></label>}
    {!patent && <fieldset>
      <legend>서지정보 <small>(선택)</small></legend>
      {legacy && <label>기존 서지정보<textarea rows={2} value={item.bibliography || ''} maxLength={3000}
        onChange={e => change({ bibliography: e.target.value })} /></label>}
      {legacy && item.bibliography?.trim() && <p>항목별로 입력하려면 기존 서지정보를 비워 주세요.</p>}
      <div className="pp-grid pp-biblio">
        {bibliographyFields.map(field =>
          <label key={field.key}>{field.label}
            <input placeholder={'example' in field ? field.example : undefined} value={item[field.key] || ''}
              maxLength={field.key.endsWith('Date') ? 10 : 2000}
              disabled={!!legacy && !!item.bibliography?.trim() && field.key !== 'publicationDate'}
              onChange={e => change({ [field.key]: e.target.value })} />
          </label>)}
      </div>
    </fieldset>}
  </Editor>;
}

export function ReportEditor({ rank, text, change }: {
  rank: number; text: string; change: (text: string) => void;
}) {
  const { busy, run } = usePortal();
  const [preview, setPreview] = useState(!!text.trim());
  const [error, setError] = useState('');
  const name = rank ? '문헌 ' + rank + ' 보고서' : '종합 보고서';
  const limit = rank ? 30000 : 120000;

  function read(file?: File) {
    if (!file || (text.trim() && !confirm('작성한 본문을 파일 내용으로 바꿀까요?'))) return;
    setError('');
    void run(async () => {
      if (file.size > 1_000_000 || !/\.(md|markdown)$/i.test(file.name)) throw new Error('1MB 이하의 Markdown 파일을 선택하세요.');
      const body = await file.text();
      if (!body.trim()) throw new Error('파일에 보고서 내용이 없습니다.');
      if (body.length > limit) throw new Error(limit.toLocaleString('ko-KR') + '자까지 입력할 수 있습니다.');
      change(body);
      setPreview(true);
    }, undefined, setError);
  }

  return <section className="pp-report-editor">
    <div className="pp-head">
      <h2>{rank ? '문헌별 보고서' : '종합보고서'}{!text.trim() && <small>(선택)</small>}</h2>
      <div className="pp-row">
        <label className="pp-upload">MD 불러오기
          <input type="file" aria-label={name + ' MD 불러오기'} accept=".md,.markdown,text/markdown" disabled={busy}
            onChange={e => { read(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        <button type="button" className="pp-small" disabled={!text.trim() || busy} onClick={() => setPreview(!preview)}>
          {preview ? '편집' : '미리보기'}
        </button>
      </div>
    </div>
    {error && <p className="pp-result-error" role="alert">{error}</p>}
    {preview ? <ReportMarkdown markdown={text.trim()} tableLabel={name + ' 표'} /> : <>
      <textarea aria-label={name} rows={10} disabled={busy} value={text} maxLength={limit}
        onChange={e => { change(e.target.value); setError(''); }} placeholder="Markdown으로 작성하거나 붙여넣기" />
      <div className="pp-row pp-report-counter">
        {text.trim() && <button type="button" disabled={busy} onClick={() => {
          if (confirm(name + ' 내용을 삭제할까요?')) { change(''); setError(''); }
        }}>보고서 삭제</button>}
        <small>{text.length.toLocaleString('ko-KR')} / {limit.toLocaleString('ko-KR')}자</small>
      </div>
    </>}
  </section>;
}
