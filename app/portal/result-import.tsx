import { useId, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { parseResultImport, resultImportExample, resultImportPrompt } from './citation-import';
import { usePortal } from './common';
import type { Citation } from './types';

export function ResultImport({ open, close, existing, limit, overall, append, source, setSource }: {
  open: boolean; close?: () => void;
  existing: Citation[]; limit: number; overall: string; append: (entries: Citation[], overall?: string) => void;
  source: string; setSource: (text: string) => void;
}) {
  const { busy } = usePortal();
  const id = useId();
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
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(resultImportPrompt(remaining));
      setNotice('프롬프트를 복사했습니다.');
    } catch { setNotice('클립보드 권한을 확인하세요.'); }
  }

  return <section className="pp-import" hidden={!open} aria-labelledby={id + '-title'}>
    <div className="pp-head">
      <h2 id={id + '-title'}><AppIcon name="clipboard-list" size={20} />JSON 일괄 추가</h2>
      <div className="pp-row">
        <button type="button" className="pp-small" aria-expanded={example} aria-controls={id + '-example'}
          onClick={() => setExample(!example)}>{example ? '예시 닫기' : '예시 보기'}</button>
        <button type="button" className="pp-small" onClick={copyPrompt}>프롬프트 복사</button>
        {close && <button type="button" className="pp-close-import" aria-label="JSON 입력 닫기" onClick={close}>
          <AppIcon name="x" size={19} />
        </button>}
      </div>
    </div>
    <pre tabIndex={0} id={id + '-example'} hidden={!example}>{example && resultImportExample(remaining)}</pre>
    <textarea aria-label="JSON 붙여넣기" rows={8} value={source} spellCheck={false} autoComplete="off"
      disabled={busy} aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined}
      placeholder={remaining ? '선행기술·보고서 JSON 붙여넣기' : '문헌 한도 도달 · 종합보고서 JSON만 추가 가능'}
      onChange={e => apply(e.target.value)} />
    {error && <p id={id + '-error'} role="alert" className="pp-result-error">{error}</p>}
    {(notice || pending) && <div className="pp-row">
      <small role="status">{notice}</small>
      {pending && <>
        <button type="button" className="pp-small" onClick={() => apply('')}>입력 지우기</button>
        <button type="button" className="pp-small" disabled={busy} onClick={() => apply(source)}>다시 적용</button>
      </>}
    </div>}
  </section>;
}
