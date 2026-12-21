import { useId, useMemo, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import NoticeMarkdown from '@/app/components/notice-markdown';
import { LITERATURE_FORMAT_PROMPT, LITERATURE_IMPORT_EXAMPLE } from '@/app/lib/evaluation';
import type { Citation } from './types';
import { parseCitationImport } from './citation-import';
import { usePortal } from './common';

export function CitationImportDialog({ existing, limit, append }: {
  existing: Citation[]; limit: number; append: (entries: Citation[]) => void;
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
  const { entries, error } = useMemo(() => {
    try {
      return { entries: source.trim() ? parseCitationImport(source, existing, limit) : [] };
    } catch (cause) {
      return { entries: [], error: cause instanceof Error ? cause.message : 'JSON을 확인하세요.' };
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
      const prompt = LITERATURE_FORMAT_PROMPT.replace('최대 7건', '최대 ' + remaining + '건');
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
        <h2 id={id}>선행문헌 일괄 추가</h2>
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
          {example ? <pre tabIndex={0}>{LITERATURE_IMPORT_EXAMPLE}</pre> :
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
            </li>)}</ol>
            {selected && <article key={selected.rank} tabIndex={0}>
              {selected.bibliography && <p>{selected.bibliography}</p>}
              <NoticeMarkdown markdown={selected.reportMd} tableLabel="문헌 보고서 미리보기 표" />
            </article>}
            {!selected && <span><AppIcon name="document-text" size={32} />문헌별 보고서 미리보기</span>}
          </div>
        </section>
      </div>
      <div className="pp-import-actions">
        <small role="status">{notice}</small>
        <button type="button" className="pp-small" onClick={close}>취소</button>
        <button type="button" className="pp-primary pp-small" disabled={busy || !entries.length || example}
          onClick={() => {
            append(entries);
            setSource('');
            dialog.current?.close();
          }}>{entries.length ? entries.length + '건 추가' : '추가'}</button>
      </div>
    </dialog>
  </>;
}
