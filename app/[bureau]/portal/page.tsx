import { notFound } from 'next/navigation';
import { parseBureauRoute } from '@/app/lib/bureaus';
import Portal from '@/app/portal/portal';

type Props = { params: Promise<{ bureau: string }> };

export async function generateMetadata({ params }: Props) {
  const bureau = parseBureauRoute((await params).bureau);
  return { title: bureau ? bureau + ' | AI 선행기술조사 포털' : '심사국 확인' };
}

export default async function PortalPage({ params }: Props) {
  const bureau = parseBureauRoute((await params).bureau);
  if (!bureau || bureau === '평가') notFound();
  return <Portal key={bureau} bureau={bureau} />;
}
