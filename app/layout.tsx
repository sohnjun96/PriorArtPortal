import type { Metadata } from 'next';
import { ErrorToastProvider } from './components/error-toast';
import 'krds-uiux/resources/css/component/output.css';
import '@fontsource-variable/noto-sans-kr';
import './globals.css';
import './krds-foundation.css';
// Pages must include these styles on the first response, before client hydration.
import './components/notice-markdown.css';
import './portal/portal.css';
import './portal/sign-in.css';
import './portal/application-number.css';
import './portal/navigation.css';
import './portal/statistics.css';
import './portal/administration.css';
import './portal/api-guide.css';
import './portal/workspace.css';
import './portal/new-request.css';
import './portal/admin-records.css';
import './portal/activity-log.css';
import './portal/report-reader.css';
import './portal/evaluation-results.css';
import './portal/utilization.css';
import './portal/citation-import.css';

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000',
  ),
  title: 'AI 선행기술조사 포털',
  description: '공개공보를 기준으로 조사를 의뢰하고 AI 모델별 보고서를 열람하고 평가하는 심사 업무 공간',
  openGraph: {
    title: 'AI 선행기술조사 포털',
    siteName: 'AI 선행기술조사 포털',
    description: '선행기술조사 의뢰, 모델별 조사 보고서와 문헌 평가',
    type: 'website',
    images: [
      {
        url: '/og-portal.png',
        width: 1200,
        height: 630,
        alt: 'AI 선행기술 검색 포털 — AI 검색 결과 평가와 전문 PDF',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'AI 선행기술조사 포털',
    description: '선행기술조사 의뢰, 모델별 조사 보고서와 문헌 평가',
    images: ['/og-portal.png'],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" data-krds-mode="light">
      <body><ErrorToastProvider>{children}</ErrorToastProvider></body>
    </html>
  );
}
