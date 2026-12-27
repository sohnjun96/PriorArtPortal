import { useId, useState } from 'react';
import { ReportMarkdown } from './report-reader';
import { normalizeLiteratureDocuments } from '@/app/lib/evaluation';
import { bibliographyFields, citationKey, citationText, hasStructuredData, normalizeCitation, type Citation } from '@/app/lib/portal/citations';
import { problem, usePortal } from './common';
import type { CitationDraft } from '@/app/lib/portal/delivery-drafts';

export function CitationEditor({ rank, entries, limit, value, changeDraft, close, commit }: {
  rank: number; entries: Citation[]; limit: number; value?: CitationDraft; changeDraft: (draft: CitationDraft) => void;
  close: () => void; commit: (next: Citation) => void;
}) {
  const { busy } = usePortal();
  const id = useId();
  const original = entries[rank - 1];
  const item: Citation = value?.item ?? (original
    ? { ...original, title: original.title === original.documentNumber ? '' : original.title }
    : { rank, kind: 'patent', title: '' });
  const claims = value?.claims ?? original?.relatedClaims?.join(', ') ?? '';
  const [error, setError] = useState('');
  const patent = item.kind === 'patent';
  const legacy = original?.kind === 'npl' && original.bibliography && !hasStructuredData(original) &&
    original.bibliography !== citationText(original);
  function change(patch: Partial<Citation>, nextClaims = claims) {
    setError('');
    // The report is edited independently on the list entry. Do not send it twice.
    changeDraft({ item: { ...item, ...patch, reportMd: undefined, relatedClaims: undefined }, claims: nextClaims });
  }
  function save() {
    try {
      if (rank > limit) throw new Error(`문헌은 최대 ${limit}건까지 추가할 수 있습니다.`);
      const common = { kind: item.kind, url: item.url, reportMd: original?.reportMd,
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
  return <form className="pp-citation-editor" aria-labelledby={id}
    onSubmit={event => { event.preventDefault(); if (!busy) save(); }}>
    <div className="pp-head">
      <h2 id={id}>{original ? '문헌 ' + rank + ' 수정' : '문헌 추가'}</h2>
      <div className="pp-reader-tabs pp-citation-kind" role="group" aria-label="문헌 종류">
        <button type="button" disabled={busy} aria-pressed={patent} onClick={() => !patent && change({ kind: 'patent' })}>특허문헌</button>
        <button type="button" disabled={busy} aria-pressed={!patent} onClick={() => patent && change({ kind: 'npl' })}>비특허문헌</button>
      </div>
    </div>
    <fieldset className="pp-entry-fields" disabled={busy}>
      {patent ? <label>특허 문헌번호
        <input data-first="" required maxLength={60} value={item.documentNumber || ''} placeholder="KR20100001234A"
          onChange={e => change({ documentNumber: e.target.value })} />
      </label> : <label>논문명·문서 제목
        <input data-first="" required maxLength={600} value={item.title}
          onChange={e => change({ title: e.target.value })} />
      </label>}
      <div className="pp-citation-details">
        <label><span>원문 URL <small>(선택)</small></span><input type="url" maxLength={2048} placeholder="https://" value={item.url || ''}
          onChange={e => change({ url: e.target.value })} /></label>
        <label><span>관련 청구항 <small>(선택)</small></span><input placeholder="1, 2, 3" pattern="[0-9]+(, *[0-9]+)*" value={claims}
          onChange={e => change({}, e.target.value)} /></label>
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
        <div className="pp-biblio">
          {bibliographyFields.map(field =>
            <label key={field.key}>{field.label}
              <input placeholder={'example' in field ? field.example : undefined} value={item[field.key] || ''}
                maxLength={field.key.endsWith('Date') ? 10 : 2000}
                disabled={!!legacy && !!item.bibliography?.trim() && field.key !== 'publicationDate'}
                onChange={e => change({ [field.key]: e.target.value })} />
            </label>)}
        </div>
      </fieldset>}
    </fieldset>
    {error && <p className="pp-result-error" role="alert">{error}</p>}
    <div className="pp-row pp-citation-actions">
      <button type="button" disabled={busy} onClick={close}>취소</button>
      <button type="submit" className="pp-primary" disabled={busy}>{original ? '변경 저장' : '목록에 추가'}</button>
    </div>
  </form>;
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
