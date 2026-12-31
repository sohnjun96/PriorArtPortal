import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import AppIcon from '@/app/components/app-icon';
import { SAMPLE_BUREAU } from '@/app/lib/bureaus';
import { validApplicationYear } from '@/app/lib/patent-number';
import { usePortal } from './common';

const fields = [
  { label: '출원번호 앞자리 (2자리)', placeholder: '10', length: 2 },
  { label: '출원연도 (4자리)', placeholder: '2026', length: 4 },
  { label: '일련번호 (최대 7자리)', placeholder: '0000000', length: 7 },
];

function focusField(field?: HTMLInputElement | null) {
  field?.focus();
  field?.select();
}

export default function ApplicationNumberForm({ onEdit, onLookup, loading, found }: {
  onEdit: () => void; onLookup: (number: string) => void; loading: boolean; found: boolean;
}) {
  const { bureau, busy } = usePortal();
  const sample = bureau === SAMPLE_BUREAU;
  const [parts, setParts] = useState(sample ? ['10', '2024', '0000001'] : ['10', '', '']);
  const [error, setError] = useState<{ index: number; message: string }>();
  const inputs = useRef<Array<HTMLInputElement | null>>([]);
  const [prefix, year, serial] = parts;
  const complete = prefix.length === 2 && year.length === 4 && serial.length > 0;

  useEffect(() => { focusField(inputs.current[1]); }, []);

  function edit(next: string[]) {
    setError(undefined);
    setParts(next);
    onEdit();
  }

  function update(index: number, value: string) {
    const digits = value.replace(/\D/g, '').slice(0, fields[index].length);
    // The year is focused by default. A leading 10 starts a full patent number.
    if (index === 1 && digits === '10') {
      edit(['10', '', '']);
      return;
    }
    edit(parts.map((part, i) => i === index ? digits : part));
    if (digits.length === fields[index].length) focusField(inputs.current[index + 1]);
  }

  function paste(event: ClipboardEvent<HTMLInputElement>, index: number) {
    const value = event.clipboardData.getData('text').trim();
    const full = /^(\d{2})[\s-]+(\d{4})[\s-]+(\d{1,7})$/.exec(value)
      || /^(\d{2})(\d{4})(\d{7})$/.exec(value.replace(/[\s-]/g, ''));
    const short = /^(\d{4})[\s-]+(\d{1,7})$/.exec(value) || /^(\d{4})(\d{7})$/.exec(value);
    const next = full?.slice(1) ?? (short && ['10', ...short.slice(1)]);
    if (next) {
      event.preventDefault();
      edit(next);
      inputs.current[2]?.focus();
      return;
    }
    // Don't let maxLength silently turn a malformed pasted number into a different application.
    event.preventDefault();
    if (/^\d+$/.test(value) && value.length <= fields[index].length) {
      update(index, value);
      return;
    }
    onEdit();
    setError({ index, message: '출원번호를 10-2024-0000001 형식으로 확인해 주세요.' });
    focusField(inputs.current[index]);
  }

  function move(event: KeyboardEvent<HTMLInputElement>, index: number) {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const { selectionStart, selectionEnd, value } = event.currentTarget;
    const left = event.key === 'Backspace' && !value || event.key === 'ArrowLeft' && selectionEnd === 0;
    const right = event.key === 'ArrowRight' && selectionStart === value.length;
    const target = left ? inputs.current[index - 1] : right ? inputs.current[index + 1] : null;
    if (!target) return;
    event.preventDefault();
    target.focus();
    const offset = left ? target.value.length : 0;
    target.setSelectionRange(offset, offset);
  }

  return <section className="pp-stack">
    <form className="pp-number-form" onSubmit={event => {
      event.preventDefault();
      if (busy || !complete || error) return;
      if (prefix !== '10') {
        setError({ index: 0, message: '현재 특허 출원번호(10)만 조회할 수 있습니다.' });
        focusField(inputs.current[0]);
        return;
      }
      if (!validApplicationYear(year)) {
        setError({ index: 1, message: '출원연도 네 자리를 확인해 주세요.' });
        focusField(inputs.current[1]);
        return;
      }
      const padded = serial.padStart(7, '0');
      edit([prefix, year, padded]);
      onLookup([prefix, year, padded].join('-'));
    }}>
      <fieldset disabled={busy}>
        <legend>출원번호 {!sample && <small>공개 특허만 조회 가능</small>}</legend>
        <div className="pp-number-parts">
          {fields.map(({ label, length, placeholder }, index) => <span key={label}>
            <input ref={node => { inputs.current[index] = node; }} className="krds-input medium"
              aria-label={label} type="text" inputMode="numeric" autoComplete="off" pattern="[0-9]*"
              required maxLength={length} placeholder={placeholder} value={parts[index]}
              aria-invalid={error?.index === index || undefined}
              aria-describedby={error?.index === index ? 'pp-number-error' : undefined}
              onChange={e => update(index, e.target.value)}
              onPaste={e => paste(e, index)} onKeyDown={e => move(e, index)} />
            {index < 2 && <span aria-hidden="true">-</span>}
          </span>)}
        </div>
      </fieldset>
      <div className="pp-number-actions">
        <button type="submit" disabled={busy || !complete || !!error} className={found ? undefined : 'pp-primary'}>
          <AppIcon name="search" />{loading ? '조회 중' : found ? '다시 조회' : '조회'}
        </button>
        {sample && <button type="button" disabled={busy} onClick={() =>
          edit(['10', '2024', String(Math.floor(Math.random() * 9999999) + 1).padStart(7, '0')])
        }>다른 연습 번호</button>}
      </div>
    </form>
    {error && <div id="pp-number-error" role="alert" className="pp-alert pp-hint">{error.message}</div>}
  </section>;
}
