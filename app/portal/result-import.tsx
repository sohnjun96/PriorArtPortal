import { useId, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { parseResultImport, resultImportExample, resultImportPrompt } from './citation-import';
import { usePortal } from './common';
import type { Citation } from './types';

export function ResultImport({ existing, limit, overall, append, source, setSource }: {
  existing: Citation[]; limit: number; overall: string; append: (entries: Citation[], overall?: string) => void;
  source: string; setSource: (text: string) => void;
}) {
  const { busy } = usePortal();
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(true);
  const [example, setExample] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const remaining = Math.max(0, limit - existing.length);
  const pending = !!source.trim();

  function apply(text: string) {
    setNotice('');
    setError('');
    setSource(text);
    if (!text.trim()) return;
    let result;
    try {
      result = parseResultImport(text, existing, limit);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'JSON 형식을 확인해 주세요.');
      return;
    }
    const { citations, overallReportMd } = result;
    if (overallReportMd && overall.trim() && overallReportMd !== overall.trim() &&
      !confirm('기존 종합 보고서를 붙여 넣은 내용으로 바꿀까요?')) {
      setNotice('교체를 취소해 입력 내용을 반영하지 않았습니다.');
      return;
    }
    append(citations, overallReportMd);
    setSource('');
    setExample(false);
    setOpen(false);
    toggle.current?.focus({ preventScroll: true });
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(resultImportPrompt(remaining));
      setNotice('프롬프트를 복사했습니다.');
    } catch { setNotice('클립보드 권한을 확인하세요.'); }
  }

  return <section className="pp-card pp-import" aria-labelledby={id + '-title'}>
    <div className="pp-head">
      <h2 id={id + '-title'}>
        <button type="button" className="pp-import-toggle" ref={toggle} aria-expanded={open} aria-controls={id}
          onClick={() => setOpen(!open)}>
          <AppIcon name="clipboard-list" size={21} />JSON 일괄 추가<span className="pp-chevron" aria-hidden="true" />
        </button>
      </h2>
      {open ? <div className="pp-row">
        <button type="button" className="pp-small" aria-expanded={example} onClick={() => setExample(!example)}>
          {example ? '예시 닫기' : '예시 보기'}
        </button>
        <button type="button" className="pp-small" onClick={copyPrompt}>프롬프트 복사</button>
      </div> : <small role="status">{pending ? '반영하지 않은 JSON이 있습니다.' :
        '문헌 ' + existing.length + '건' + (overall ? ' · 종합 보고서 1건' : '')}</small>}
    </div>
    <div id={id} hidden={!open}>
      {example && <pre tabIndex={0}>{resultImportExample(remaining)}</pre>}
      <textarea aria-label="JSON 붙여넣기" rows={3} value={source} spellCheck={false} autoComplete="off"
        disabled={busy} aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined}
        placeholder={remaining ? '문헌과 종합 보고서가 담긴 JSON을 붙여 넣으면 아래에 바로 추가됩니다.' :
          '문헌 수가 상한에 도달했습니다. 종합 보고서만 JSON으로 추가할 수 있습니다.'}
        onChange={e => apply(e.target.value)} />
      {error && <p id={id + '-error'} role="alert" className="pp-result-error">{error}</p>}
      {(notice || pending) && <div className="pp-row">
        <small role="status">{notice}</small>
        {pending && <>
          <button type="button" className="pp-small" onClick={() => apply('')}>입력 지우기</button>
          <button type="button" className="pp-small" disabled={busy} onClick={() => apply(source)}>다시 적용</button>
        </>}
      </div>}
    </div>
  </section>;
}
