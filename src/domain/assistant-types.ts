import type { Collection, Currency, EntryDraft, Kind, Workspace } from './ledger';

// Mirrors the website's lib/ai-contract.ts, which validates every request on the server.
export const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
export const MAX_PREVIEWS = 150;
export type Attachment = { name: string; type: string; data: string };
export type ChatMessage = { role: 'user' | 'assistant'; text: string; attachments?: Attachment[] };
export type ProposedEntry = {
  kind: Kind;
  occurred_on: string | null;
  description: string;
  amount: string;
  currency: Currency;
  account_id: string | null;
  destination_account_id: string | null;
  category_id: string | null;
  notes: string;
  reimbursable: string;
  counterparty: string;
  due_on: string | null;
  people: { counterparty: string; amount: string; due_on: string | null }[];
  custom: Record<string, string | boolean>;
  source: { filename: string; page: number | null; quote: string } | null;
  warnings: string[];
};
export type Statement = {
  filename: string;
  currency: Currency;
  opening_balance: string | null;
  closing_balance: string | null;
  total_debits: string | null;
  total_credits: string | null;
  transaction_count: number | null;
};
export type DraftPreview = {
  draft: EntryDraft;
  currency: Currency;
  source: ProposedEntry['source'];
  warnings: string[];
  errors: Record<string, string>;
  duplicates: string[];
};
export type ReportEvidence = { id: string; title: string; data: Record<string, unknown> };
export type ReportDownload = {
  kind: 'overview' | 'transactions' | 'reimbursements' | 'investments';
  period: string;
  currency: Currency;
  scope: 'sheet' | 'all';
  sheet_id: string | null;
};
export type WorkspaceChange = {
  id: string;
  collection: Collection;
  rows: Workspace[Collection];
  title: string;
  detail: string;
  remove?: { id: string; paymentGroup?: string };
};
export type AssistantResult = {
  text: string;
  previews: DraftPreview[] | null;
  statement: Statement | null;
  evidence: ReportEvidence[];
  downloads?: ReportDownload[];
  changes?: WorkspaceChange[];
};

export function previewForModel({
  draft,
  currency,
  source,
  warnings,
}: DraftPreview): ProposedEntry {
  return {
    kind: draft.kind as Kind,
    occurred_on: draft.occurred_on || null,
    description: draft.description,
    amount: draft.amount,
    currency,
    account_id: draft.account_id || null,
    destination_account_id: draft.destination_account_id,
    category_id: draft.category_id,
    notes: draft.notes,
    reimbursable: draft.reimbursable,
    counterparty: draft.counterparty,
    due_on: draft.due_on,
    people: (draft.people ?? []).map(({ counterparty, amount, due_on }) => ({
      counterparty,
      amount,
      due_on,
    })),
    custom: draft.custom as Record<string, string | boolean>,
    source,
    warnings,
  };
}
