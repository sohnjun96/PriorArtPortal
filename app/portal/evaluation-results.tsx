import { useRef, useState, type Ref } from 'react';
import AppIcon from '@/app/components/app-icon';
import { requestMemoLimit, type EvaluationResults as Results } from '@/app/lib/portal/request-evaluation';
import { call, Data, modelText, usePortal } from './common';
import { useEvaluationSave, SaveStatus } from './evaluation-autosave';

type OpenDocument = (jobId: string, citationId?: string) => void;

function OverallMemo({ path, data, input }: { path: string; data: Results; input: Ref<HTMLTextAreaElement> }) {
  const { bureau, busy } = usePortal();
  const [memo, setMemo] = useState(data.memo);
  const revision = useRef(data.revision);
  const { state, error, save, flush } = useEvaluationSave<{ memo: string }>(
    path, data.revision ? 'saved' : 'clean', async snapshot => {
      const response = await call<{ revision: string }>(bureau, path, 'PUT', { ...snapshot, revision: revision.current });
      revision.current = response.revision;
      return 'saved';
    },
  );

  return <section className="pp-overall-memo" aria-label="전체 메모">
    <div>
      <label htmlFor="pp-request-memo">전체 메모 <small>(선택)</small></label>
      <SaveStatus state={state} error={error} flush={flush} />
    </div>
    <textarea ref={input} id="pp-request-memo" rows={3} maxLength={requestMemoLimit} value={memo} disabled={busy}
      placeholder="이 의뢰에 대한 메모를 남겨 주세요. 나만 볼 수 있습니다."
      onBlur={flush} onChange={event => {
        setMemo(event.target.value);
        save({ memo: event.target.value });
      }} />
  </section>;
}

function ResultsTable({ models, openDocument, jump }: {
  models: Results['models']; openDocument: OpenDocument; jump: () => void;
}) {
  const { busy } = usePortal();
  const documents = models.flatMap(model => model.documents);
  const scores = documents.map(doc => doc.score).filter(score => score != null);
  const average = scores.length ? (scores.reduce((sum, score) => sum + score, 0) / scores.length).toFixed(2) : null;
  const cited = documents.filter(doc => doc.cited).length;
  const drafts = models.filter(model => model.hasDraft).map(model => modelText(model.model));
  return <section className="pp-eval-results" aria-labelledby="pp-eval-title">
    <header>
      <h2 id="pp-eval-title"><AppIcon name="clipboard-list" size={21} />선행기술 평가 결과</h2>
      <div className="pp-eval-counts">
        <span>문헌 <strong>{documents.length}건</strong></span>
        {average && <span>평균 <strong>{average}점</strong></span>}
        <span>인용 <strong>{cited}건</strong></span>
      </div>
      <button type="button" className="pp-eval-jump" disabled={busy} onClick={jump}>
        전체 메모<AppIcon name="arrow-right" size={16} />
      </button>
    </header>
    {drafts.length > 0 && <p className="pp-eval-pending" role="status">
      {drafts.join(', ')} 평가에 임시 저장된 수정 내용이 있습니다. 문헌 평가에서 ‘수정 저장’을 누르면 결과에 반영됩니다.
    </p>}
    <div className="pp-eval-documents" role="region" aria-label="선행기술 평가 결과 표" tabIndex={0}>
      <table>
        <caption className="ui-sr-only">모델별 선행기술 평가 결과</caption>
        <thead><tr>
          {['AI 모델', '특허 여부', '선행기술 명', '품질 점수', '인용 여부'].map(label => <th scope="col" key={label}>{label}</th>)}
        </tr></thead>
        {models.map(({ jobId, model, documents }) => <tbody key={jobId}>
          {documents.length === 0 && <tr className="pp-eval-empty">
            <td>{modelText(model)}</td><td colSpan={4}>납품된 선행기술이 없습니다.</td>
          </tr>}
          {documents.map(doc => {
            const title = doc.title || doc.documentNumber || '제목 없음';
            return <tr key={doc.citationId}>
              <td>{modelText(model)}</td>
              <td>{doc.kind === 'patent' ? '특허' : '비특허'}</td>
              <td><button className="pp-eval-link" type="button" disabled={busy}
                onClick={() => openDocument(jobId, doc.citationId)}>
                <span>{title}</span>{doc.documentNumber && title !== doc.documentNumber && <small>{doc.documentNumber}</small>}
              </button></td>
              <td><span className="pp-eval-score">
                <span className="ui-sr-only">품질 점수 </span>{doc.score == null ? '미평가' : doc.score + '점'}
                {doc.score != null && <span className="pp-eval-scale" aria-hidden="true">
                  {[1, 2, 3, 4, 5].map(n => <i key={n} data-filled={n <= (doc.score ?? 0)} />)}
                </span>}
              </span></td>
              <td><span className="pp-eval-cited" data-cited={doc.cited}>
                {doc.cited && <span className="pp-tick" aria-hidden="true" />}
                {doc.cited == null ? '미확정' : doc.cited ? '인용' : '미인용'}
              </span></td>
            </tr>;
          })}
        </tbody>)}
      </table>
    </div>
  </section>;
}

export default function EvaluationResults({ requestId, openDocument }: { requestId: string; openDocument: OpenDocument }) {
  const { dataPrefix } = usePortal();
  const input = useRef<HTMLTextAreaElement>(null);
  const path = dataPrefix + '/requests/' + requestId + '/evaluation';
  return <div className="pp-eval-summary">
    <Data<Results> path={path}>{data => <>
      <ResultsTable models={data.models} openDocument={openDocument} jump={() => input.current?.focus()} />
      <OverallMemo path={path} data={data} input={input} />
    </>}</Data>
  </div>;
}
