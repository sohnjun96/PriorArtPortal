import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import AppIcon from '@/app/components/app-icon';
import { usePortal } from './common';

export function RecordDialog({ title, children, close, back, backLabel = '의뢰 상세로 돌아가기', size }: {
  title: ReactNode; children: ReactNode; close: () => void; back?: () => void; backLabel?: string; size: 'filters' | 'case' | 'report' | 'utilization';
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const canGoBack = !!back;
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    (dialog.querySelector<HTMLElement>('[data-initial]:enabled') ?? dialog.querySelector<HTMLButtonElement>('header button'))?.focus();
  }, [size, canGoBack]);
  return <dialog ref={ref} className="pp-work-dialog pp-record-dialog" data-size={size} aria-labelledby={id}
    onCancel={event => { event.preventDefault(); (back ?? close)(); }}>
    <header className="pp-head">
      {back && <button type="button" aria-label={backLabel} onClick={back}><AppIcon name="arrow-left" /></button>}
      <h2 id={id}>{title}</h2>
      <button type="button" aria-label="닫기" onClick={close}><AppIcon name="x" size={21} /></button>
    </header>
    {children}
  </dialog>;
}

type Action = {
  label: string;
  submit: () => Promise<unknown>;
  success?: string;
  confirm?: string;
  disabled?: boolean;
  danger?: boolean;
};

export function AdminDialog({ title, children, changed, close, action, secondary, wide }: {
  title: string; children: ReactNode; changed: boolean; close: (saved: boolean) => void;
  action?: Action; secondary?: Action; wide?: boolean;
}) {
  const { busy, run, setDirty, refresh } = usePortal();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [review, setReview] = useState<Action>();
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.querySelector<HTMLElement>(review ? '[data-cancel]' : '[data-initial]')?.focus();
  }, [review]);
  useEffect(() => { if (error) feedback.current?.focus(); }, [error, busy]);
  useEffect(() => {
    setDirty(changed);
    return () => setDirty(false);
  }, [changed, setDirty]);

  function cancel() {
    if (busy) return;
    if (review) { setError(''); setReview(undefined); return; }
    if (!changed || confirm('변경 내용을 저장하지 않고 닫을까요?')) close(false);
  }
  function submit(next: Action) {
    if (busy || next.disabled) return;
    setError('');
    if (next.confirm && !review) { setReview(next); return; }
    run(async () => {
      await next.submit();
      setDirty(false);
      close(true);
      refresh();
    }, next.success, setError);
  }
  const primary = review ?? action;
  return <dialog ref={dialog} aria-labelledby={id} className="pp-work-dialog pp-admin-dialog" data-wide={wide}
    onCancel={event => { event.preventDefault(); cancel(); }}>
    <header className="pp-head">
      <h2 id={id}>{review?.label ?? title}</h2>
      <button disabled={busy} aria-label={review ? '수정 화면으로 돌아가기' : '닫기'} onClick={cancel}><AppIcon name="x" size={21} /></button>
    </header>
    <form aria-busy={busy} onSubmit={e => { e.preventDefault(); if (primary) submit(primary); }}>
      <div className="pp-admin-body">
        {error && <div ref={feedback} tabIndex={-1} className="pp-hint pp-alert" role="alert">{error}</div>}
        {review ? <p className="pp-admin-confirm" role="alert">{review.confirm}</p> : children}
      </div>
      <footer className="pp-admin-actions">
        {!review && secondary && <button type="button" className="pp-danger pp-small" disabled={busy || secondary.disabled}
          onClick={() => submit(secondary)}>{secondary.label}</button>}
        <button type="button" data-cancel="" disabled={busy} onClick={cancel} className={primary ? undefined : 'pp-primary'}>
          {primary ? '취소' : '확인 후 닫기'}
        </button>
        {primary && <button type="submit" disabled={busy || primary.disabled} className={primary.danger ? 'pp-admin-danger' : 'pp-primary'}>
          {busy ? '저장 중' : primary.label}
        </button>}
      </footer>
    </form>
  </dialog>;
}
