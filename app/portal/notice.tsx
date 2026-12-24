import { useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import NoticeMarkdown from '@/app/components/notice-markdown';
import { noticeLimit, type PortalNotice } from '@/app/lib/portal/notice';
import { AdminDialog } from './admin-dialog';
import { call, timeText, useData, usePortal } from './common';
import './notice.css';

function NoticeEditor({ notice, close }: { notice: PortalNotice; close: () => void }) {
  const { bureau, busy } = usePortal();
  const [draft, setDraft] = useState(notice.markdown);
  const content = draft.trim();
  const changed = content !== notice.markdown;
  const save = (markdown: string) => call(bureau, '/notice', 'PUT', { version: notice.version, markdown });
  return <AdminDialog wide title={bureau + ' 공지사항 ' + (notice.markdown ? '수정' : '작성')} changed={changed} close={close}
    action={{
      label: notice.markdown ? '변경 저장' : '공지 게시', disabled: !content || !changed,
      submit: () => save(content), success: bureau + ' 내 의뢰 화면에 공지를 게시했습니다.',
    }}
    secondary={notice.markdown ? {
      label: '공지 내리기', submit: () => save(''), success: bureau + ' 공지를 내렸습니다.',
      confirm: bureau + ' 내 의뢰 화면에서 공지를 내릴까요? 공지 내용도 삭제됩니다.',
    } : undefined}>
    <label>공지 내용 (마크다운)
      <textarea data-initial="" rows={8} disabled={busy} value={draft} maxLength={noticeLimit}
        placeholder="예) **의뢰 마감일**은 12월 20일입니다." onChange={e => setDraft(e.target.value)} />
      <small>{draft.length.toLocaleString('ko-KR')} / {noticeLimit.toLocaleString('ko-KR')}자</small>
    </label>
    <section className="pp-notice-preview">
      <h3>미리보기</h3>
      {content ? <NoticeMarkdown markdown={content} /> : <p>게시하면 {bureau}의 ‘내 의뢰’ 제목 위에 표시됩니다.</p>}
    </section>
  </AdminDialog>;
}

export function NoticePanel({ manage = false }: { manage?: boolean }) {
  const { bureau, busy, revision, refresh } = usePortal();
  const { data, error } = useData<PortalNotice>(bureau, '/notice', revision);
  const [editing, edit] = useState(false);
  if (error) return <div className="pp-hint pp-alert" role="alert">
    공지사항을 불러오지 못했습니다. <button disabled={busy} onClick={refresh}>다시 시도</button>
  </div>;
  if (!data || (!manage && !data.markdown)) return null;
  return <section className="pp-card pp-notice" aria-labelledby="pp-notice-title">
    <header className="pp-head">
      <div className="pp-row">
        <h2 id="pp-notice-title"><AppIcon name="notification" size={22} />{bureau} 공지사항</h2>
        {manage && <span className="pp-admin-badge" data-role={data.markdown ? 'active' : 'inactive'}>
          {data.markdown ? '게시 중' : '미게시'}
        </span>}
        {data.markdown && data.updatedAt && <small><time dateTime={data.updatedAt}>{timeText(data.updatedAt)} 수정</time></small>}
      </div>
      {manage && <button className="pp-small" disabled={busy} aria-haspopup="dialog" onClick={() => edit(true)}>
        {data.markdown ? '공지 수정' : '공지 작성'}
      </button>}
    </header>
    {data.markdown ? <NoticeMarkdown markdown={data.markdown} /> : <p>공지를 게시하면 {bureau}의 ‘내 의뢰’ 제목 위에 표시됩니다.</p>}
    {editing && <NoticeEditor notice={data} close={() => edit(false)} />}
  </section>;
}
