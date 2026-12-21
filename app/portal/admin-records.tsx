import { useId, useLayoutEffect, useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import type { AdminCase, AdminReference, RecordJob, RecordOptions, RecordOwner, RecordPage } from '@/app/lib/portal/admin-records';
import { Empty, Heading, modelText, numberText, PortalContext, problem, ScopePicker, Status, timeText, useData, usePortal } from './common';
import { ReportDocument } from './report-reader';
import type { Evaluation, Organization, Result } from './types';

type Section = 'cases' | 'literature';
type Report = Pick<RecordOwner, 'applicationNumber' | 'bureau' | 'demo' | 'examiner'> &
  Pick<RecordJob, 'jobId' | 'version' | 'model'> & { rank?: number };
type Open = (report: Report) => void;

const names = { cases: '의뢰 목록', literature: 'AI 선행기술 목록' };
const requestDate = new Intl.DateTimeFormat('ko-KR', { year:'numeric', month:'2-digit', day:'2-digit', timeZone:'Asia/Seoul' });
const initial = { month:'', division:'', examiner:'', model:'', state:'', kind:'', q:'' };
const states = {
  cases: { pending:'접수', in_progress:'조사 중', failed:'조사 실패', partial:'일부 납품', waiting:'평가 대기',
    rating:'일부 평가', evaluated:'평가 완료', cancelled:'취소' },
  literature: { waiting:'평가 대기', evaluated:'평가 완료', cited:'인용', uncited:'미인용', undecided:'인용 미확정' },
};
const citedText = (cited: number | boolean | null) => cited == null ? '미확정' : cited ? '인용' : '미인용';
const versions = (job: RecordJob | AdminReference) =>
  [job.modelVersion, job.promptVersion && '프롬프트 ' + job.promptVersion].filter(Boolean).join(' · ');

function ReportDialog({ report, close }: { report: Report; close: () => void }) {
  const portal = usePortal();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [rank, setRank] = useState(report.rank ?? 1);
  const bureau = report.demo ? portal.bureau : report.bureau;
  const dataPrefix = report.demo ? '/admin/deliveries' : '';
  const path = dataPrefix + '/results/' + report.jobId;
  const version = '?version=' + report.version;
  const result = useData<Result>(bureau, path + version, portal.revision);
  const evaluation = useData<{evaluation: Evaluation | null}>(bureau, path + '/evaluation' + version, portal.revision);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const payload = result.data?.payload;
  const review = evaluation.data?.evaluation;
  const selected = payload?.citations.find(c => c.rank === rank);
  const rating = review?.ratings.find(r => r.citationId === selected?.citationId);
  const error = result.error || evaluation.error;
  return <PortalContext.Provider value={{ ...portal, bureau, dataPrefix }}>
    <dialog ref={ref} className="pp-work-dialog pp-record-dialog" aria-labelledby={id} onCancel={close}>
      <header className="pp-head">
        <h2 id={id}>{report.demo && <span className="pp-demo-label">데모</span>}
          {numberText(report.applicationNumber)} · {modelText(report.model)} · {report.examiner}</h2>
        <button aria-label="닫기" onClick={close}><AppIcon name="x" size={21} /></button>
      </header>
      {error ? <div className="pp-hint pp-alert" role="alert">{problem(error)} <button onClick={portal.refresh}>다시 시도</button></div>
        : !result.data || !payload || !evaluation.data ? <div className="pp-wait" role="status">결과 불러오는 중</div>
        : <>
          <div className="pp-record-result">
            <div className="pp-stat-switch" role="group" aria-label="납품 문헌">
              {payload.citations.map(c => <button key={c.citationId} className="pp-small" aria-pressed={rank === c.rank}
                onClick={() => setRank(c.rank)}>문헌 {c.rank}</button>)}
              {payload.overallReportMd && <button className="pp-small" aria-pressed={!selected} onClick={() => setRank(0)}>종합 보고서</button>}
            </div>
            {selected && <strong>{rating ? citedText(rating.cited) + ' · ' + rating.score + '점' : '평가 대기'}</strong>}
          </div>
          <div className="pp-record-scroll" key={rank}>
            <ReportDocument result={result.data} citation={selected} />
            {!payload.citations.length && <p className="pp-record-note">선행기술 0건 · {payload.shortfallReason}</p>}
            {review?.comment && <p className="pp-record-note"><b>평가 의견</b> {review.comment}</p>}
          </div>
        </>}
    </dialog>
  </PortalContext.Provider>;
}

function CaseList({ items, open }: { items: AdminCase[]; open: Open }) {
  const [selected, select] = useState(items[0].requestId);
  const item = items.find(r => r.requestId === selected) ?? items[0];
  const detail = useRef<HTMLElement>(null);
  return <div className="pp-case-browser">
    <div className="pp-case-index" aria-label="의뢰 선택" role="group">
      {items.map(r => <button key={r.requestId} aria-pressed={r.requestId === item.requestId}
        onClick={event => {
          select(r.requestId);
          if (detail.current && detail.current.getBoundingClientRect().top > event.currentTarget.getBoundingClientRect().bottom) {
            detail.current.scrollIntoView({ block:'start' });
          }
        }}>
        <span><b>{r.demo && <span className="pp-demo-label">데모</span>}{numberText(r.applicationNumber)}</b><Status state={r.state} /></span>
        <strong>{r.title}</strong>
        <small>{r.division} · {r.examiner} · {r.cpc[0] || '—'}</small>
      </button>)}
    </div>
    <section className="pp-case-detail" aria-label="의뢰 상세" ref={detail}>
      <div className="pp-head"><h2>{item.demo && <span className="pp-demo-label">데모</span>}{numberText(item.applicationNumber)}</h2>
        <Status state={item.state} />
      </div>
      <h3>{item.title}</h3>
      <dl>
        <dt>심사관</dt><dd>{[!item.demo && item.bureau, item.division, item.examiner].filter(Boolean).join(' · ')}</dd>
        <dt>의뢰 일시</dt><dd>{timeText(item.requestedAt)}</dd>
        <dt>CPC</dt><dd>{item.cpc.join(', ') || '—'}</dd>
        <dt>검색 기준일</dt><dd>{item.referenceDate}</dd>
        <dt>청구범위</dt><dd>{[item.versionLabel, item.targets.length ? '제' + item.targets.join(', ') + '항' : '전체 청구항'].filter(Boolean).join(' · ')}</dd>
        {!!item.notes && <><dt>요청사항</dt><dd>{item.notes}</dd></>}
      </dl>
      <div className="pp-head">
        <h3>AI 검색 결과</h3>
        <small>납품 {item.delivered} / {item.jobs.length} · 평가 {item.evaluated} / {item.jobs.length}</small>
      </div>
      {item.jobs.map(job => <div className="pp-case-job" key={job.jobId}>
        <div>
          <div className="pp-row"><strong>{modelText(job.model)}</strong>
            <Status state={job.evaluated ? 'evaluated' : job.state === 'delivered' ? 'waiting' : job.state} />
          </div>
          {versions(job) && <small>{versions(job)}</small>}
          {job.author && <small>AI 담당자 {job.author}{job.deliveredAt && ' · ' + timeText(job.deliveredAt)}</small>}
          {job.deliveredAt && <span>문헌 {job.documents}건
            {!!job.evaluated && <> · 인용 {job.cited}건{job.avgScore != null && ' · 평균 ' + job.avgScore.toFixed(2) + '점'}</>}
          </span>}
        </div>
        {job.deliveredAt && <button className="pp-small" aria-haspopup="dialog"
          onClick={() => open({ ...item, ...job })}>결과 보기</button>}
      </div>)}
    </section>
  </div>;
}

function Literature({ items, open }: { items: AdminReference[]; open: Open }) {
  return <div className="pp-reference-table" role="region" tabIndex={0} aria-label="AI 선행기술 목록">
    <table aria-label="문헌별 검색 결과와 평가">
      <thead><tr>{['출원번호','심사관','AI 담당자','AI 모델','선행기술 문헌','인용 여부','점수','평가 상태'].map(title =>
        <th key={title} scope="col">{title}</th>)}</tr></thead>
      <tbody>{items.map(r => <tr key={r.citationId} onClick={event => {
        if ((event.target as Element).closest('button') || window.getSelection()?.type === 'Range') return;
        open(r);
      }}>
        <td>{r.demo && <span className="pp-demo-label">데모</span>}{numberText(r.applicationNumber)}
          <small>{requestDate.format(new Date(r.requestedAt))}</small>
        </td>
        <td><span className="pp-record-mobile">심사관 </span>{r.examiner}<small>{r.division}</small></td>
        <td><span className="pp-record-mobile">AI 담당자 </span>{r.author || '—'}</td>
        <td>{modelText(r.model)}{versions(r) && <small>{versions(r)}</small>}</td>
        <th scope="row">
          <small>{r.rank}위 · {r.kind === 'patent' ? '특허' : '비특허'}{!!r.hasReport && ' · 보고서'}</small>
          <button aria-haspopup="dialog" onClick={() => open(r)}>{r.documentNumber || r.referenceTitle || r.bibliography}</button>
          {r.kind === 'patent' && r.referenceTitle !== r.documentNumber && <small>{r.referenceTitle}</small>}
        </th>
        <td>{r.score == null ? '—' : citedText(r.cited)}</td>
        <td>{r.score == null ? '—' : r.score + '점'}</td>
        <td><Status state={r.score == null ? 'waiting' : 'evaluated'} /></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

export function AdminRecords({ section }: { section: Section }) {
  const { bureau, scope, dataPrefix, refresh, busy, revision } = usePortal();
  const [target, setTarget] = useState('');
  const [filters, setFilters] = useState(initial);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [report, open] = useState<Report>();
  const literature = section === 'literature';
  const root = (dataPrefix || '/admin') + '/' + section;
  const organizations = useData<{items:Organization[]}>(bureau, '/organizations', revision);
  const selectBureau = !dataPrefix && bureau !== '샘플';
  const params = new URLSearchParams();
  if (scope === 'combined') params.set('includeDemo', '1');
  if (selectBureau && !target) params.set('all', '1');
  if (filters.month) params.set('month', filters.month);
  if (filters.division) params.set('division', filters.division);
  const options = useData<RecordOptions>(target || bureau, root + '?detail=filters&' + params, revision);
  for (const [key, val] of Object.entries(filters)) if (val) params.set(key, val);
  params.set('page', String(page));
  const path = root + '?' + params;
  const result = useData<RecordPage<AdminCase | AdminReference>>(target || bureau, path, revision);
  const data = result.data;
  const error = options.error || organizations.error || result.error;
  function change(field:keyof typeof initial, val:string) {
    const reset = field === 'month' || field === 'division';
    setFilters({ ...filters, q:query.trim(), ...(reset ? { division:'', examiner:'', model:'' } : {}), [field]:val });
    setPage(1);
  }
  function picker(field: keyof typeof initial, label: string, values?: string[]) {
    return <select aria-label={label} value={filters[field]} disabled={busy || !values} onChange={e => change(field, e.target.value)}>
      <option value="">{field === 'month' ? '전체 기간' : '전체 ' + label}</option>
      {values?.map(v => <option key={v} value={v}>{field === 'model' ? modelText(v) : v}</option>)}
    </select>;
  }
  return <>
    <Heading title={names[section]}>
      <div className="pp-row">
        {selectBureau && <select aria-label="심사국" value={target} onChange={e => {
          setTarget(e.target.value); setFilters(initial); setQuery(''); setPage(1);
        }}>
          <option value="">전체 심사국</option>
          {organizations.data?.items.map(o => <option key={o.bureau}>{o.bureau}</option>)}
        </select>}
        <ScopePicker />
        <button className="pp-small" disabled={busy} onClick={refresh}><AppIcon name="refresh" size={18} />새로고침</button>
      </div>
    </Heading>
    <form className="pp-record-filters" aria-label={names[section] + ' 조회 조건'}
      onSubmit={e => { e.preventDefault(); change('q', query.trim()); }}
      onReset={e => { e.preventDefault(); setPage(1); setQuery(''); setFilters(initial); }}>
      {picker('month', '의뢰월', options.data?.months)}
      {picker('division', '심사과', options.data?.divisions)}
      {picker('examiner', '심사관 ID', options.data?.examiners)}
      {picker('model', 'AI 모델', options.data?.models)}
      {literature && <select aria-label="문헌 종류" value={filters.kind} onChange={e => change('kind', e.target.value)}>
        <option value="">전체 문헌</option><option value="patent">특허</option><option value="npl">비특허</option>
      </select>}
      <select aria-label={literature ? '평가 상태' : '의뢰 상태'} value={filters.state} onChange={e => change('state', e.target.value)}>
        <option value="">전체 상태</option>{Object.entries(states[section]).map(([id, text]) => <option key={id} value={id}>{text}</option>)}
      </select>
      <div className="pp-row">
        <input type="search" aria-label={names[section] + ' 검색'} maxLength={150} value={query}
          onChange={e => { setQuery(e.target.value); if (!e.target.value && filters.q) change('q', ''); }}
          placeholder={literature ? '출원번호, 담당자, 문헌번호 또는 문헌명' : '출원번호, 발명의 명칭, 심사관 ID 또는 CPC'} />
        <button className="pp-primary" disabled={busy}><AppIcon name="search" size={18} />검색</button>
        <button type="reset" disabled={busy}>초기화</button>
      </div>
    </form>
    {error ? <div className="pp-hint pp-alert" role="alert">{problem(error)} <button onClick={refresh}>다시 시도</button></div>
      : !data ? <div className="pp-wait" role="status">목록 불러오는 중</div> : <>
      <div className="pp-record-count"><b>{data.total}건</b>
        {(page > 1 || data.pages > 1) && <div className="pp-row">
          <button className="pp-small" disabled={page === 1} onClick={() => setPage(page - 1)}>이전</button>
          {page} / {data.pages}
          <button className="pp-small" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>다음</button>
        </div>}
      </div>
      {!data.items.length ? <Empty>조회 결과가 없습니다.</Empty>
        : literature ? <Literature items={data.items as AdminReference[]} open={open} />
        : <CaseList items={data.items as AdminCase[]} open={open} />}
    </>}
    {report && <ReportDialog report={report} close={() => open(undefined)} />}
  </>;
}
