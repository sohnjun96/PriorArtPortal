import { useId, useMemo, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import NoticeMarkdown from '@/app/components/notice-markdown';
import { LITERATURE_FORMAT_PROMPT, LITERATURE_IMPORT_EXAMPLE } from '@/app/lib/evaluation';
import type { Citation } from './types';
import { parseResultImport } from './citation-import';
import { usePortal } from './common';

export function CitationImportDialog({ existing, limit, append, hasOverall }: {
  existing: Citation[]; limit: number; append: (entries: Citation[], overall?: string) => void; hasOverall: boolean;
}) {
  const { busy } = usePortal();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [source, setSource] = useState('');
  const [position, setPosition] = useState(0);
  const [example, setExample] = useState(false);
  const [notice, setNotice] = useState('');
  const remaining = limit - existing.length;
  const { citations: entries, error, overallReportMd } = useMemo<{
    citations: Citation[]; error?: string; overallReportMd?: string;
  }>(() => {
    try {
      return source.trim() ? parseResultImport(source, existing, limit) : { citations: [] };
    } catch (cause) {
      return { citations: [], error: cause instanceof Error ? cause.message : 'JSON을 확인하세요.' };
    }
  }, [source, existing, limit]);
  const selected = entries[position];
  const close = () => {
    if (source.trim() && !confirm('붙여넣은 내용을 추가하지 않고 닫을까요?')) return;
    setSource('');
    dialog.current?.close();
  };
  const copyPrompt = async () => {
    try {
      const prompt = LITERATURE_FORMAT_PROMPT.replace('최대 7건', '최대 ' + remaining + '건')
        + '\n문헌별 reportMarkdown과 종합 보고서는 선택입니다. 보고서가 없으면 해당 필드를 생략하세요. 종합 보고서는 documents 배열과 같은 단계의 overallReportMd에 마크다운으로 넣으세요. 날짜는 YYYY, YYYY-MM, YYYY-MM-DD 중 확인한 범위만 기재하세요.';
      await navigator.clipboard.writeText(prompt);
      setNotice('프롬프트를 복사했습니다.');
    } catch { setNotice('클립보드 권한을 확인하세요.'); }
  };
  return <>
    <button type="button" className="pp-primary pp-small" disabled={busy || remaining <= 0} aria-haspopup="dialog"
      onClick={() => {
        setNotice(''); setExample(false); setPosition(0);
        dialog.current?.showModal(); input.current?.focus();
      }}><AppIcon name="clipboard-list" size={19} />JSON 일괄 추가</button>
    <dialog className="pp-work-dialog pp-import" aria-labelledby={id} ref={dialog} onChange={e => e.stopPropagation()}
      onCancel={e => { e.preventDefault(); close(); }}>
      <div className="pp-head">
        <h2 id={id}>선행기술 일괄 추가</h2>
        <button type="button" onClick={close} aria-label="닫기"><AppIcon name="x" size={20} /></button>
      </div>
      <div className="pp-import-grid">
        <section>
          <div className="pp-import-label">
            {example ? <h3>JSON 예시</h3> : <label htmlFor={id + '-json'}>JSON 붙여넣기</label>}
            <button type="button" className="pp-small" aria-pressed={example} onClick={() => setExample(!example)}>
              {example ? '입력하기' : '예시 보기'}
            </button>
            <button type="button" className="pp-small" onClick={copyPrompt}>프롬프트 복사</button>
          </div>
          {example ? <pre tabIndex={0}>{JSON.stringify({
            documents: [
              {kind: 'patent', number: 'KR20100001234A'},
              JSON.parse(LITERATURE_IMPORT_EXAMPLE).documents[1],
            ].slice(0, remaining),
            overallReportMd: '## 종합 보고서 (선택)',
          }, null, 2)}</pre> :
            <textarea id={id + '-json'} value={source} ref={input} spellCheck={false} autoComplete="off"
              aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined}
              onChange={e => { setSource(e.target.value); setPosition(0); setNotice(''); }} />}
          {error && !example && <p id={id + '-error'} role="alert" className="pp-hint pp-alert">{error}</p>}
        </section>
        <section>
          <div className="pp-import-label"><h3>추가할 문헌</h3><small>{entries.length} / {remaining}건</small></div>
          <div className="pp-import-preview">
            <ol>{entries.map((c,i) => <li key={i}>
              <button type="button" aria-pressed={i === position} onClick={() => setPosition(i)}>
                <small>{c.rank} · {c.kind === 'patent' ? '특허' : '비특허'}</small>
                <strong>{c.documentNumber || c.title}</strong>
              </button>
            </li>)}
            {overallReportMd && <li><button type="button" aria-pressed={position === -1} onClick={() => setPosition(-1)}>
              <strong>종합 보고서</strong></button></li>}</ol>
            {selected && <article key={selected.rank} tabIndex={0}>
              <p>{selected.bibliography || selected.documentNumber}</p>
              {selected.url && <p>{selected.url}</p>}
              {selected.reportMd && <NoticeMarkdown markdown={selected.reportMd} tableLabel="문헌 보고서 미리보기 표" />}
            </article>}
            {position === -1 && overallReportMd && <article tabIndex={0}>
              <NoticeMarkdown markdown={overallReportMd} tableLabel="종합 보고서 미리보기 표" /></article>}
            {!entries.length && <span><AppIcon name="document-text" size={32} />선행기술 미리보기</span>}
          </div>
        </section>
      </div>
      <div className="pp-import-actions">
        <small role="status">{notice}</small>
        <button type="button" className="pp-small" onClick={close}>취소</button>
        <button type="button" className="pp-primary pp-small" disabled={busy || !entries.length || example}
          onClick={() => {
            if (overallReportMd && hasOverall && !confirm('기존 종합 보고서를 붙여 넣은 내용으로 바꿀까요?')) return;
            append(entries, overallReportMd);
            setSource('');
            dialog.current?.close();
          }}>{entries.length ? entries.length + '건 추가' : '추가'}</button>
      </div>
    </dialog>
  </>;
}
