import type { Citation } from '@/app/lib/portal/citations';
import type { ModelPrompt } from '@/app/lib/portal/prompts';
import type { RequestEvaluation } from '@/app/lib/portal/request-evaluation';
import type { ReportSelection } from './statistics-report';

export type { Citation };
export type Actor = { id: string; sessionScope?: string; loginId?: string; bureau: string; division: string; role: 'examiner' | 'frontier' | 'admin'; frontierBureaus: string[] };
export type Organization = { bureau: string; divisions: string[] };
export type Lookup = {
  lookupId: string; applicationNumber: string; title: string; publicationNumber: string;
  publicationDate: string; applicationDate: string; cpc: string[]; history: { date: string; title: string }[];
  priorities?: { country: string; number: string; date: string }[];
  claimSets: { claimSetId: string; source: string; sourceDate: string; versionLabel: string; claims: { number: number; text: string }[] }[];
  warnings: string[]; expiresAt: string;
};
export type RequestRow = {
  evaluation?: RequestEvaluation;
  demo?: boolean;
  requestId: string; applicationNumber: string; title: string; requestedAt: string; claimSetId: string;
  bureau: string; division: string; searchReferenceDate: string; searchNotes: string;
  state: string; jobs: Job[]; canCancel: boolean;
  cpc?: string[]; versionLabel?: string; evaluationState?: 'waiting' | 'pending' | 'reviewing' | 'partial' | 'complete';
};
export type Job = Omit<RequestRow, 'jobs' | 'canCancel' | 'evaluationState' | 'evaluation'> & {
  prompt?: ModelPrompt;
  jobId: string; model: string; mine: boolean; leaseId?: string; assignmentRevision?: number;
  resultId?: string; evaluated: boolean; draftAt?: number; hasDeliveryDraft?: boolean;
  version?: number; failureReason?: string; maxCitations: number;
};
export type Payload = {
  model: string; modelVersion: string; methodVersion: string; searchedAt: string; claimSetId: string;
  overallReportMd?: string; citations: Citation[]; shortfallReason?: string;
};
export type Result = {
  resultId: string; jobId: string; version: number; resultVersionId: string;
  deliveredAt: string; canEdit: boolean; canReadEvaluation: boolean; canEvaluate: boolean; payload: Payload;
};
export type Rating = { citationId: string; rank: number; cited: boolean | null; score: number };
export type Evaluation = { resultVersionId: string; ratings: Rating[]; comment: string };
export type AdminPage = 'admin' | 'examiners' | 'models' | 'cases' | 'literature' | 'activity';
type DivisionView = { page: 'divisions'; bureau: string; division?: string };
export type ReportView = { page: 'report'; from: { page: 'admin' | 'stats' } | DivisionView; selection: ReportSelection };
export type View =
  | { page: 'requests' | 'lookup' | 'jobs' | 'stats' | 'keys' | 'profile' | AdminPage }
  | DivisionView
  | ReportView
  | { page: 'read'; resultId: string; from: 'requests' | 'jobs'; title: string; job: Job; jobs?: Job[]; demo?: boolean; showResults?: boolean }
  | { page: 'deliver'; job: Job; result?: Result };
export type Go = (view: View) => void;
