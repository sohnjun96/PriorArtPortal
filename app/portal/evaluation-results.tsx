import { useRef, useState } from 'react';
import AppIcon from '@/app/components/app-icon';
import { citationLabel } from '@/app/lib/portal/citations';
import { requestMemoLimit, type EvaluationPreview } from '@/app/lib/portal/request-evaluation';
import { call, Data, modelText, usePortal } from './common';
import { useAutosave, SaveStatus } from './autosave';

type OpenDocument = (jobId: string, citationId?: string) => void;

function Submission({ path, data, onSubmitted, back }: {
  path: string; data: EvaluationPreview; onSubmitted: () => void; back: () => void;
}) {
  const { bureau, busy, run, flushSaves } = usePortal();
  const [confirmed, setConfirmed] = useState(() => data.models.every(model => model.submitted));
  const [key] = useState(() => crypto.randomUUID());
  const [memo, setMemo] = useState(data.memo);
  const revision = useRef(data.revision);
  const memoPath = path + '?memo=1';
  const { state, error, save, flush, compare } = useAutosave<{ memo: string }>(
    memoPath, data.revision ? 'saved' : 'clean', async (snapshot, id) => {
      const response = await call<{ revision: string }>(bureau, memoPath, 'PUT', { ...snapshot, revision: revision.current }, id);
      revision.current = response.revision;
      return 'saved';
    },
    async snapshot => {
      const latest = await call<EvaluationPreview>(bureau, path + '?preview=1');
      if (latest.models.every(model => model.submitted)) throw new Error('이미 제출한 평가입니다. 의뢰를 다시 열어 주세요.');
      const rebase = () => { revision.current = latest.revision; };
      return {
        server: latest.memo, local: snapshot.memo, rebase,
        accept() { rebase(); setMemo(latest.memo); return 'saved'; },
      };
    },
  );

  function finish() {
    run(async () => {
      if ((await flushSaves())?.includes(false)) throw new Error('전체 피드백을 저장한 뒤 다시 시도해 주세요.');
      const versions = data.models.map(({ resultVersionId, revision }) => ({ resultVersionId, revision }));
      await call(bureau, path, 'POST', { versions, memoRevision: revision.current }, key);
      setConfirmed(true);
      onSubmitted();
    });
  }
  if (confirmed) return <section className="pp-overall-memo" aria-label="제출한 평가">
    {memo.trim() && <>
      <h2>전체 피드백 <small>(나만 보기)</small></h2>
      <p className="pp-saved-feedback">{memo.trim()}</p>
    </>}
    <footer className="pp-eval-confirm">
      <span className="pp-eval-complete" role="status">
        <span className="pp-tick" aria-hidden="true" />평가 제출 완료
      </span>
      <button type="button" disabled={busy} onClick={back}>내 의뢰로 돌아가기</button>
    </footer>
  </section>;
  return <section className="pp-overall-memo" aria-label="전체 피드백">
    <div>
      <label htmlFor="pp-request-memo">전체 피드백 <small>(선택 · 나만 보기)</small></label>
      <SaveStatus state={state} error={error} flush={flush} compare={compare} />
    </div>
    <textarea id="pp-request-memo" rows={3} maxLength={requestMemoLimit} value={memo} disabled={busy}
      onBlur={flush} onChange={event => {
        setMemo(event.target.value);
        save({ memo: event.target.value });
      }} />
    <footer className="pp-eval-confirm">
      <p id="pp-submit-notice">제출 후에는 평가와 피드백을 수정할 수 없습니다.</p>
      <button type="button" className="pp-primary" disabled={busy} onClick={finish} aria-describedby="pp-submit-notice">
        <span className="pp-tick" aria-hidden="true" />{data.models.length > 1 ? '전체 평가 제출' : '평가 제출'}
      </button>
    </footer>
  </section>;
}

function ResultsTable({ models, openDocument }: {
  models: EvaluationPreview['models']; openDocument: OpenDocument;
}) {
  const { busy } = usePortal();
  const documents = models.flatMap(model => model.documents);
  const scores = documents.map(doc => doc.score).filter(score => score != null);
  const average = scores.length ? (scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(2) : null;
  const cited = documents.filter(doc => doc.cited).length;
  return <section className="pp-eval-results" aria-labelledby="pp-eval-title">
    <header>
      <h2 id="pp-eval-title"><AppIcon name="clipboard-list" size={21} />문헌별 평가</h2>
      <div className="pp-eval-counts">
        <span>문헌 <strong>{documents.length}건</strong></span>
        {average && <span>평균 <strong>{average}점</strong></span>}
        <span>인용 <strong>{cited}건</strong></span>
      </div>
    </header>
    <div className="pp-eval-documents" role="region" aria-label="선행기술 평가 결과 표" tabIndex={0}>
      <table>
        <caption className="ui-sr-only">모델별 선행기술 평가 결과</caption>
        <thead><tr>
          {['AI 모델', '유형', '문헌', '품질 점수', '인용 여부'].map(label => <th scope="col" key={label}>{label}</th>)}
        </tr></thead>
        {models.map(({ jobId, model, documents }) => <tbody key={jobId}>
          {documents.length === 0 && <tr className="pp-eval-empty">
            <td>{modelText(model)}</td><td colSpan={4}>조사 문헌 없음</td>
          </tr>}
          {documents.map(doc => {
            const { title, subtitle } = citationLabel(doc, true);
            return <tr key={doc.citationId}>
              <td>{modelText(model)}</td>
              <td>{doc.kind === 'patent' ? '특허' : '비특허'}</td>
              <td><button className="pp-eval-link" type="button" disabled={busy}
                onClick={() => openDocument(jobId, doc.citationId)}>
                <span>{title || '제목 없음'}</span>{subtitle && <small>{subtitle}</small>}
              </button></td>
              <td><span className="pp-eval-score">
                <span className="ui-sr-only">품질 점수 </span>{doc.score == null ? '미평가' : doc.score + '점'}
                {doc.score != null && <span className="pp-eval-scale" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map(n => <i key={n} data-filled={n <= (doc.score ?? 0)} />)}
                </span>}
              </span></td>
              <td><span className="pp-eval-cited" data-cited={doc.cited}>
                {doc.cited && <span className="pp-tick" aria-hidden="true" />}
                {doc.cited == null ? '미선택' : doc.cited ? '인용' : '미인용'}
              </span></td>
            </tr>;
          })}
        </tbody>)}
      </table>
    </div>
  </section>;
}

export default function EvaluationResults({ requestId, openDocument, onSubmitted, back }: {
  requestId: string; openDocument: OpenDocument; onSubmitted: () => void; back: () => void;
}) {
  const { dataPrefix } = usePortal();
  const path = dataPrefix + '/requests/' + requestId + '/evaluation';
  return <div className="pp-eval-summary">
    <Data<EvaluationPreview> path={path + '?preview=1'}>{data => <>
      <ResultsTable models={data.models} openDocument={openDocument} />
      <Submission path={path} data={data} onSubmitted={onSubmitted} back={back} />
    </>}</Data>
  </div>;
}
