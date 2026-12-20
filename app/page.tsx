import type { Metadata } from 'next';
import { PUBLIC_BUREAUS, SAMPLE_BUREAU, bureauPath } from './lib/bureaus';
import AppIcon from './components/app-icon';
import './home.css';

export const metadata: Metadata = {
  title: '심사국 선택 | AI 선행기술조사 포털',
  description: '심사국을 선택해 조사를 의뢰하고 모델별 검색 결과를 확인하세요.',
};

export default function Home() {
  return (
    <main className="bureau-home">
      <div className="bureau-home-content">
        <header className="bureau-home-brand">
          <span className="bureau-home-mark" aria-hidden="true">AI</span>
          <span>AI 선행기술조사 포털</span>
        </header>
        <h1 id="bureau-home-title">심사국 선택</h1>
        <nav aria-labelledby="bureau-home-title">
          <ul className="bureau-home-list">
            {PUBLIC_BUREAUS.map((bureau) => (
              <li key={bureau}>
                <a className="bureau-home-link" href={bureauPath(bureau) + '/portal'}>
                  <span>{bureau}</span>
                  <AppIcon name="arrow-right" size={24} />
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <a className="bureau-home-sample" href={bureauPath(SAMPLE_BUREAU) + '/portal'}>샘플로 체험하기<AppIcon name="arrow-right" size={20} /></a>
        <details className="bureau-legacy">
          <summary>기존 월별 평가 업무</summary>
          <nav aria-label="기존 월별 평가">
            {([...PUBLIC_BUREAUS, SAMPLE_BUREAU] as const).map(name => <a key={name} href={bureauPath(name)}>{name}</a>)}
          </nav>
        </details>
      </div>
    </main>
  );
}
