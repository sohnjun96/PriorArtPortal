import type { Metadata } from 'next';
import Portal from './portal/portal';

export const metadata: Metadata = {
  title: '로그인 | AI 선행기술조사 포털',
  description: 'AI 선행기술조사 의뢰, 보고서 열람 및 문헌 평가',
};

export default function Home() {
  return <Portal bureau="portal" />;
}
