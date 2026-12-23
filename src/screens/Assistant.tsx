import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import {
  ClipboardCheck,
  Paperclip,
  Send,
  Share2,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react-native';
import { Page } from '../components/Page';
import type { AssistantProgress } from '../data/assistant';
import { aiAvailable, askAssistant, canAttach, pickAttachment } from '../data/assistant-client';
import type { Row } from '../data/repository';
import { shareStatement } from '../data/statement';
import { statementChecks } from '../domain/assistant-report';
import {
  previewForModel,
  type AssistantResult,
  type Attachment,
  type ChatMessage,
  type DraftPreview,
  type ReportDownload,
  type Statement,
  type WorkspaceChange,
} from '../domain/assistant-types';
import {
  accountCurrency,
  accountName,
  amountText,
  categoryName,
  kinds,
  money,
  newId,
  parseMoney,
  periodLabel,
  reimbursementMode,
  validateFormEntry,
  workspaceForBook,
  type Entry,
  type Kind,
} from '../domain/ledger';
import { quickReply } from '../domain/quick-answers';
import { useAuth } from '../state/auth';
import { useReport } from '../state/finance';
import { useWorkspace } from '../state/workspace';
import { Markdown } from '../ui/markdown';
import {
  Body,
  Button,
  ErrorNote,
  Glyph,
  Input,
  Panel,
  Title,
  styles,
  useSubmission,
} from '../ui/primitives';
import { useTheme, wash } from '../ui/theme';

type Message = ChatMessage & {
  id: string;
  instant?: boolean;
  downloads?: ReportDownload[];
};
// The website links these to report details. Mobile shows the answer only.
const withoutReferences = (text: string) => text.replace(/ ?\[R\d+(?:, ?R\d+)*\]/g, '');
const starters = [
  'How much did I spend this week?',
  'Compare this month with last month',
  'Show my largest expenses this month',
];

export function Assistant() {
  const f = useReport('Assistant');
  return (
    <Page route="Assistant">
      <Chat key={f.sheetId} />
    </Page>
  );
}

function Chat() {
  const f = useReport('Assistant');
  const t = useTheme();
  const { height } = useWindowDimensions();
  const { client, demo } = useAuth();
  const { data, store } = useWorkspace();
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<Attachment[]>([]);
  const [previews, setPreviews] = useState<DraftPreview[]>([]);
  const [statement, setStatement] = useState<Statement | null>(null);
  const [changes, setChanges] = useState<WorkspaceChange[]>([]);
  const [checked, setChecked] = useState(false);
  const [progress, setProgress] = useState({ question: '', status: '', text: '' });
  const asking = useSubmission();
  const saving = useSubmission();
  const controller = useRef<AbortController | null>(null);
  const thread = useRef<ComponentRef<typeof ScrollView>>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const canAsk = aiAvailable && !demo && !!client;
  const locked = asking.busy || saving.busy;
  // A draft keeps its ID when saved, so it leaves this list even when saved from the entry form.
  const pending = previews.filter((p) => !data.transactions.some((e) => e.id === p.draft.id));
  const checks = statementChecks(previews, statement);
  const needsCheck = checks.some((check) => !check.ok) && !checked;

  function ready(preview: DraftPreview): Entry | null {
    if (preview.duplicates.length) return null;
    const account = f.bookData.accounts.find((a) => a.id === preview.draft.account_id);
    if (!account || accountCurrency(account) !== preview.currency) return null;
    const mode = reimbursementMode(preview.draft, preview.currency);
    return validateFormEntry(f.bookData, preview.draft, mode).entry ?? null;
  }
  const entries = pending.map(ready).filter((entry) => entry !== null);

  function applyResult(result: AssistantResult) {
    if (result.previews) {
      setPreviews(result.previews);
      setStatement(result.statement);
      setChecked(false);
    }
    if (result.changes?.length) setChanges((current) => [...current, ...result.changes!]);
  }
  const reply = (result: AssistantResult, instant = false): Message => ({
    id: newId(),
    role: 'assistant',
    text: result.text,
    instant,
    downloads: result.downloads,
  });

  async function send(question = text) {
    const input = question.trim();
    if (locked || (!input && !files.length)) return;
    // Routine requests are answered from the records already on this device, without AI.
    const quick = files.length
      ? null
      : quickReply(data, f.sheetId, input, f.currency, {
          hasDrafts: pending.length + changes.length > 0,
        });
    if (quick) {
      asking.setError('');
      setMessages((current) => [
        ...current,
        { id: newId(), role: 'user', text: input },
        reply(quick, true),
      ]);
      setText('');
      applyResult(quick);
      return;
    }
    await ask(
      input || 'Read this statement and prepare an editable transaction preview.',
      messages,
      files,
    );
  }
  function ask(question: string, history: Message[], attachments: Attachment[] = []) {
    const composed = history === messages;
    return asking.run(async () => {
      if (!canAsk || !client)
        throw Error(
          demo
            ? 'I can’t answer that one in the demo. Sign in to ask the AI, or try one of the examples.'
            : 'I can’t answer that one here. AI questions work in the Android and iOS apps and on the website.',
        );
      if (history.length >= 28)
        throw Error('This chat is full. Save or discard your drafts, then start a new chat.');
      const abort = new AbortController();
      controller.current = abort;
      setProgress({ question: composed ? question : '', status: '', text: '' });
      const user: Message = {
        id: newId(),
        role: 'user',
        text: question,
        ...(attachments.length ? { attachments } : {}),
      };
      const conversation = [...history, user];
      const update = (event: AssistantProgress) =>
        setProgress((current) =>
          event.type === 'text'
            ? { ...current, text: current.text + event.text }
            : event.type === 'reset'
              ? { ...current, text: '' }
              : { ...current, status: event.text },
        );
      try {
        const result = await askAssistant(
          client,
          {
            messages: conversation.map(({ role, text: body, attachments: sent }) => ({
              role,
              text: body,
              ...(sent ? { attachments: sent } : {}),
            })),
            sheet_id: f.sheetId,
            currency: f.currency,
            previews: pending.map(previewForModel),
            statement,
          },
          abort.signal,
          update,
        );
        if (abort.signal.aborted) return;
        setMessages([...conversation, reply(result)]);
        if (composed) {
          setText('');
          setFiles([]);
        }
        applyResult(result);
      } catch (reason) {
        if (abort.signal.aborted) throw Error('Request stopped. No entries were saved.');
        throw reason;
      } finally {
        controller.current = null;
      }
    });
  }
  function askInstead(id: string) {
    const index = messages.findIndex((message) => message.id === id);
    // Drop the instant answer so the AI replies to the question itself.
    if (index > 0) void ask(messages[index - 1].text, messages.slice(0, index - 1));
  }
  const confirm = (message: string) =>
    setMessages((current) => [...current, { id: newId(), role: 'assistant', text: message }]);
  const saveDrafts = () =>
    saving.run(async () => {
      let saved = 0;
      try {
        for (const entry of entries) {
          await store.save('transactions', entry);
          saved++;
        }
      } finally {
        if (saved) confirm(`Saved ${saved} ${saved === 1 ? 'entry' : 'entries'} to this sheet.`);
      }
    });
  const saveChange = (change: WorkspaceChange) =>
    saving.run(async () => {
      const row = change.rows[0] as Row;
      const original = (data[change.collection] as Row[]).find((item) => item.id === row.id);
      await store.save(change.collection, { ...original, ...row } as Row, original);
      setChanges((current) => current.filter((item) => item.id !== change.id));
      confirm(`Saved: ${change.title}.`);
    });
  function discard() {
    setPreviews([]);
    setStatement(null);
    saving.setError('');
  }
  function reset() {
    setMessages([]);
    setText('');
    setFiles([]);
    setChanges([]);
    discard();
    asking.setError('');
  }
  const share = (file: ReportDownload) =>
    saving.run(() =>
      shareStatement(
        file.scope === 'all' ? data : workspaceForBook(data, file.sheet_id ?? f.sheetId),
        file.period,
        file.currency,
        file.kind[0].toUpperCase() + file.kind.slice(1),
        undefined,
        demo,
      ),
    );
  const bubble = (mine: boolean) => ({
    alignSelf: mine ? ('flex-end' as const) : ('flex-start' as const),
    maxWidth: '94%' as const,
    gap: 8,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: t.line,
    backgroundColor: mine ? wash(t, 'orchid') : t.surface,
  });

  return (
    <View style={styles.stack}>
      <Panel tone="orchid">
        <View style={styles.between}>
          <View style={[styles.row, styles.grow]}>
            <Glyph icon={Sparkles} tone="orchid" />
            <Title>Finance assistant</Title>
          </View>
          {!!(messages.length || pending.length || changes.length) && (
            <Button
              quiet
              icon={Trash2}
              label="Start a new chat"
              disabled={locked}
              onPress={reset}
            />
          )}
        </View>
        {!messages.length && !asking.busy && (
          <>
            <Body muted>
              Ask about your money, or describe what you spent or earned. You review every entry
              before it is saved.
            </Body>
            {starters.map((starter) => (
              <Button
                key={starter}
                quiet
                style={{ justifyContent: 'flex-start' }}
                onPress={() => void send(starter)}
              >
                {starter}
              </Button>
            ))}
          </>
        )}
        {!!(messages.length || asking.busy) && (
          <ScrollView
            ref={thread}
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={{ maxHeight: Math.max(200, height - 600 - files.length * 56) }}
            contentContainerStyle={{ gap: 10 }}
            onContentSizeChange={() => thread.current?.scrollToEnd({ animated: false })}
          >
            {messages.map((message) => (
              <View key={message.id} style={bubble(message.role === 'user')}>
                {message.role === 'user' ? (
                  <Body>{message.text}</Body>
                ) : (
                  <Markdown>{withoutReferences(message.text)}</Markdown>
                )}
                {message.attachments?.map((file, index) => (
                  <Body key={index} muted size={12}>
                    {file.name}
                  </Body>
                ))}
                {message.downloads?.map((file, index) => (
                  <Button
                    key={index}
                    secondary
                    icon={Share2}
                    disabled={locked}
                    onPress={() => void share(file)}
                  >
                    {`${file.kind[0].toUpperCase() + file.kind.slice(1)} PDF · ${periodLabel(file.period)} · ${file.currency}`}
                  </Button>
                ))}
                {message.instant && (
                  <View style={[styles.actions, { gap: 0 }]}>
                    <Body muted size={12}>
                      Answered on this device, without AI.
                    </Body>
                    {canAsk && (
                      <Button quiet disabled={locked} onPress={() => askInstead(message.id)}>
                        Ask AI instead
                      </Button>
                    )}
                  </View>
                )}
              </View>
            ))}
            {asking.busy && !!progress.question && (
              <View style={bubble(true)}>
                <Body>{progress.question}</Body>
              </View>
            )}
            {asking.busy && (
              <View style={bubble(false)} accessibilityLiveRegion="polite">
                {progress.text ? (
                  <Markdown>{withoutReferences(progress.text)}</Markdown>
                ) : (
                  <Body muted>{progress.status || 'Checking your records…'}</Body>
                )}
              </View>
            )}
          </ScrollView>
        )}
        <Input
          label="Your message"
          placeholder="Ask a question or describe what to record…"
          value={text}
          onChangeText={setText}
          editable={!asking.busy}
          maxLength={24000}
          multiline
          style={{ minHeight: 76, maxHeight: 180, textAlignVertical: 'top' }}
        />
        {files.map((file, index) => (
          <View key={index} style={styles.between}>
            <Body size={13} style={styles.grow} lines={1}>
              {file.name}
            </Body>
            <Button
              quiet
              disabled={locked}
              onPress={() => setFiles((current) => current.filter((_, i) => i !== index))}
            >
              Remove
            </Button>
          </View>
        ))}
        <View style={styles.row}>
          {canAsk && canAttach && (
            <Button
              secondary
              icon={Paperclip}
              label="Attach a statement"
              disabled={locked}
              onPress={() =>
                void saving.run(async () => {
                  const sent = messages.flatMap((message) => message.attachments ?? []);
                  const file = await pickAttachment([...sent, ...files]);
                  if (file) setFiles((current) => [...current, file]);
                })
              }
            />
          )}
          {asking.busy ? (
            <Button
              secondary
              icon={Square}
              style={styles.grow}
              onPress={() => controller.current?.abort()}
            >
              Stop
            </Button>
          ) : (
            <Button
              icon={Send}
              style={styles.grow}
              disabled={saving.busy || (!text.trim() && !files.length)}
              onPress={() => void send()}
            >
              Send
            </Button>
          )}
        </View>
        {!!asking.error && <ErrorNote>{asking.error}</ErrorNote>}
        {canAsk && (
          <Body muted size={11}>
            Common questions and simple entries are handled on this device. For everything else,
            Google Gemini processes your messages, attachments and relevant records.
          </Body>
        )}
      </Panel>
      {!!saving.error && <ErrorNote>{saving.error}</ErrorNote>}
      {changes.map((change) => {
        // Grouped payments must be saved together, which only the website supports.
        const supported = !change.remove && change.rows.length === 1;
        return (
          <Panel key={change.id} tone="amber">
            <Title>{change.title}</Title>
            <Body muted>{change.detail}</Body>
            {supported ? (
              <Button busy={saving.busy} disabled={locked} onPress={() => void saveChange(change)}>
                Confirm change
              </Button>
            ) : (
              <Body size={13}>Use the Finance Studio website to finish this change.</Body>
            )}
            <Button
              quiet
              disabled={locked}
              onPress={() =>
                setChanges((current) => current.filter((item) => item.id !== change.id))
              }
            >
              Discard change
            </Button>
          </Panel>
        );
      })}
      {!!pending.length && (
        <Panel tone="amber">
          <View style={styles.row}>
            <Glyph icon={ClipboardCheck} tone="amber" />
            <Title>
              {pending.length === 1 ? 'Review your draft' : `Review ${pending.length} drafts`}
            </Title>
          </View>
          {checks.map((check) => (
            <Body key={check.label} size={12} color={check.ok ? t.positive : t.danger}>
              {`${check.ok ? '✓' : '!'} ${check.label}: ${check.detail}`}
            </Body>
          ))}
          {pending.map((preview) => {
            const { draft, currency } = preview;
            const amount = parseMoney(draft.amount, currency);
            const target = draft.destination_account_id;
            const owed = draft.people?.length
              ? draft.people
              : draft.reimbursable
                ? [{ counterparty: draft.counterparty, amount: draft.reimbursable }]
                : [];
            return (
              <View
                key={draft.id}
                style={{ gap: 4, paddingTop: 12, borderTopWidth: 1, borderColor: t.line }}
              >
                <View style={styles.between}>
                  <Body bold style={styles.grow}>
                    {draft.description || 'Add a description'}
                  </Body>
                  <Body bold>{amount === null ? 'Amount needed' : money(amount, currency)}</Body>
                </View>
                <Body muted size={12}>
                  {[
                    kinds[draft.kind as Kind],
                    draft.occurred_on || 'Date needed',
                    draft.account_id
                      ? accountName(f.bookData, draft.account_id) +
                        (target ? ' → ' + accountName(f.bookData, target) : '')
                      : 'Choose an account',
                    ...(draft.category_id ? [categoryName(f.bookData, draft.category_id)] : []),
                  ].join(' · ')}
                </Body>
                {!!owed.length && (
                  <Body muted size={12}>
                    {'Owed to you: ' +
                      owed
                        .map(
                          (person) =>
                            `${person.counterparty || 'Someone'} ${money(parseMoney(person.amount, currency) ?? 0, currency)}`,
                        )
                        .join(', ')}
                  </Body>
                )}
                {!!preview.duplicates.length && (
                  <Body size={12} color={t.danger}>
                    Possible duplicate. Save it only if this is a separate transaction.
                  </Body>
                )}
                {preview.warnings.map((warning) => (
                  <Body key={warning} muted size={12}>
                    {warning}
                  </Body>
                ))}
                <Button
                  secondary
                  disabled={locked}
                  onPress={() =>
                    f.open({
                      type: 'entry',
                      draft: {
                        ...draft,
                        amount: amount === null ? draft.amount : amountText(amount, currency),
                      },
                    })
                  }
                >
                  {ready(preview) ? 'Review or edit' : 'Complete details'}
                </Button>
              </View>
            );
          })}
          {checks.some((check) => !check.ok) && (
            <Button quiet disabled={locked || checked} onPress={() => setChecked(true)}>
              {checked ? 'Differences checked' : 'I checked these differences'}
            </Button>
          )}
          {!!entries.length && (
            <Button
              busy={saving.busy}
              disabled={locked || needsCheck}
              onPress={() => void saveDrafts()}
            >
              {entries.length === 1 ? 'Save 1 entry' : `Save ${entries.length} entries`}
            </Button>
          )}
          <Button quiet disabled={locked} onPress={discard}>
            Discard drafts
          </Button>
        </Panel>
      )}
    </View>
  );
}
