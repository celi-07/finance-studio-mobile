import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Banknote, ChevronRight, CircleAlert, Pencil, Trash2 } from 'lucide-react-native';
import { failureText, type AssetMatch } from '../data/prices';
import {
  accountHoldings,
  assetCode,
  isFetched,
  isOldPrice,
  LOT,
  parseQuantity,
  parseUnitPrice,
  priceRoute,
  showPrice,
  showQuantity,
  tradesInLots,
  unitPrice,
} from '../domain/holdings';
import {
  accountCurrency,
  amountText,
  currencies,
  currencyLabel,
  dayLabel,
  money,
  newId,
  parseMoney,
  signed,
  today,
  type Account,
  type Currency,
  type Holding,
  type Workspace,
} from '../domain/ledger';
import { useFinance, type Editor } from '../state/finance';
import { useHoldings } from '../state/holdings';
import { useWorkspace } from '../state/workspace';
import {
  Body,
  Button,
  ErrorNote,
  Input,
  Segments,
  Select,
  Sheet,
  styles,
  useSubmission,
} from '../ui/primitives';
import { alpha, useTheme, wash } from '../ui/theme';

const stamp = new Intl.DateTimeFormat('en', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Jakarta',
});
const inWholeLots = (holding: Holding) =>
  tradesInLots(holding) && Number(holding.quantity) % LOT === 0;
function amountOf(holding: Holding, currency: Currency) {
  if (holding.kind === 'cash')
    return holding.symbol === currency
      ? 'In this account'
      : `${holding.symbol} ${showQuantity(holding.quantity)}`;
  if (inWholeLots(holding)) {
    const lots = Number(holding.quantity) / LOT;
    return `${showQuantity(String(lots))} ${lots === 1 ? 'lot' : 'lots'}`;
  }
  const unit =
    holding.kind === 'security'
      ? 'shares'
      : holding.kind === 'custom'
        ? 'units'
        : assetCode(holding);
  return `${showQuantity(holding.quantity)} ${unit}`;
}

function Badge({ kind, symbol }: Pick<Holding, 'kind' | 'symbol'>) {
  const t = useTheme();
  const tone = { crypto: 'amber', security: 'blue', cash: 'mint', custom: 'orchid' } as const;
  const color = t[tone[kind]];
  return (
    <View
      style={{
        width: 44,
        height: 40,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: wash(t, tone[kind]),
        borderWidth: 1,
        borderColor: alpha(color, 0.19),
      }}
    >
      {kind === 'cash' ? (
        <Banknote size={18} color={color} />
      ) : kind === 'custom' ? (
        <Pencil size={16} color={color} />
      ) : (
        <Body bold size={11} color={color} lines={1}>
          {assetCode({ kind, symbol }).slice(0, 4)}
        </Body>
      )}
    </View>
  );
}
function Note({ children }: { children: ReactNode }) {
  const t = useTheme();
  return (
    <View
      accessibilityRole="alert"
      style={{
        flexDirection: 'row',
        gap: 9,
        padding: 12,
        borderRadius: 12,
        backgroundColor: wash(t, 'amber'),
      }}
    >
      <CircleAlert size={17} color={t.amber} style={{ marginTop: 1 }} />
      <View style={[styles.grow, { gap: 8 }]}>{children}</View>
    </View>
  );
}

export function HoldingsList({ workspace, account }: { workspace: Workspace; account: Account }) {
  const t = useTheme();
  const f = useFinance();
  const { problems: allProblems, updating, service } = useHoldings();
  const problems = allProblems[account.id] ?? [];
  const currency = accountCurrency(account);
  const { rows, moved, missing, total } = accountHoldings(workspace, account.id, currency);
  if (!rows.length) return null;
  const edit = (original: Holding) => f.open({ type: 'holding', accountId: account.id, original });
  const kept = problems.flatMap((problem) => {
    const row = rows.find((item) => item.holding.id === problem.id);
    return row && row.value !== null ? [{ ...problem, holding: row.holding }] : [];
  });
  const recorded = workspace.balance_updates.some(
    (row) => row.account_id === account.id && row.recorded_on === today(),
  );
  const busy = updating.includes(account.id);
  return (
    <View style={{ gap: 12 }} accessibilityState={{ busy }}>
      <View>
        {rows.map(({ holding, value }, index) => {
          const unit = unitPrice(holding);
          const route = priceRoute(holding, currency);
          const home = holding.kind === 'cash' && holding.symbol === currency;
          const gain =
            value !== null && holding.cost_minor !== null ? value - holding.cost_minor : null;
          const worth = value === null ? 'No price' : money(value, currency);
          return (
            <Pressable
              key={holding.id}
              accessibilityRole="button"
              accessibilityLabel={`${holding.name}, ${amountOf(holding, currency)}, ${worth}`}
              accessibilityHint="Edit this asset"
              disabled={account.archived}
              onPress={() => edit(holding)}
              style={({ pressed }) => ({
                paddingVertical: 12,
                gap: 5,
                borderTopWidth: index ? 1 : 0,
                borderColor: t.line,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <View style={styles.row}>
                <Badge kind={holding.kind} symbol={holding.symbol} />
                <View style={styles.grow}>
                  <Body bold size={14} lines={1}>
                    {holding.name}
                  </Body>
                  <Body muted size={12} lines={1}>
                    {amountOf(holding, currency)}
                  </Body>
                </View>
                <View style={{ alignItems: 'flex-end', flexShrink: 0 }}>
                  <Body bold size={14}>
                    {value === null ? '—' : money(value, currency)}
                  </Body>
                  {gain !== null && (
                    <Body size={12} color={gain > 0 ? t.positive : gain < 0 ? t.danger : t.muted}>
                      {signed(gain, currency)}
                    </Body>
                  )}
                </View>
                <ChevronRight size={14} color={t.muted} />
              </View>
              {!home && (
                <Body
                  size={11}
                  muted={unit !== null && !isOldPrice(holding)}
                  color={unit === null || isOldPrice(holding) ? t.amber : undefined}
                  style={{ marginLeft: 54 }}
                >
                  {unit === null
                    ? 'No price yet'
                    : `${showPrice(unit, currency)} each · ${
                        holding.price_source === 'manual' ? 'Your price' : route || 'Yahoo Finance'
                      } · ${stamp.format(new Date(holding.priced_at!))}`}
                </Body>
              )}
            </Pressable>
          );
        })}
        {!!moved && (
          <View style={{ paddingVertical: 12, borderTopWidth: 1, borderColor: t.line }}>
            <View style={styles.row}>
              <Badge kind="cash" symbol={currency} />
              <View style={styles.grow}>
                <Body bold size={14}>
                  {moved > 0 ? 'Not assigned yet' : 'Taken out since'}
                </Body>
                <Body muted size={12}>
                  {moved > 0
                    ? 'Added after you last checked these amounts. Edit an asset once you’ve bought something.'
                    : 'Withdrawn after you last checked these amounts. Edit what you sold.'}
                </Body>
              </View>
              <Body bold size={14}>
                {signed(moved, currency)}
              </Body>
            </View>
          </View>
        )}
      </View>
      {!!missing.length && !busy && (
        <Note>
          <Body size={13}>
            {missing.map((row) => row.name).join(', ')} {missing.length === 1 ? 'has' : 'have'} no
            price, so today’s total hasn’t been saved. The estimate above is from before.{' '}
            {service &&
            missing.some((row) => problems.find((p) => p.id === row.id)?.reason === 'unavailable')
              ? 'Try Update prices again shortly, or enter a price yourself.'
              : 'Enter a price yourself to include it.'}
          </Body>
          {missing.map((row) => (
            <Button key={row.id} secondary icon={Pencil} onPress={() => edit(row)}>
              Set price for {assetCode(row)}
            </Button>
          ))}
        </Note>
      )}
      {!!kept.length && (
        <Note>
          <Body size={13}>
            {[...new Set(kept.map((row) => row.reason))]
              .map(
                (reason) =>
                  `Couldn’t update ${kept
                    .filter((row) => row.reason === reason)
                    .map((row) => assetCode(row.holding))
                    .join(', ')}: ${failureText[reason]}.`,
              )
              .join(' ')}{' '}
            The last price is still used, with its date shown.
          </Body>
        </Note>
      )}
      {recorded && total !== null && (
        <Note>
          <Body size={13}>
            These add up to {money(total, currency)}, but you recorded a balance for today, so that
            balance is used. Delete it in Entries to use the holdings total.
          </Body>
        </Note>
      )}
    </View>
  );
}

type Choice = Pick<Holding, 'kind' | 'symbol' | 'name'> & { detail?: string };
function ChoiceRow({
  choice,
  title,
  detail,
  onPress,
}: {
  choice: Choice;
  title: string;
  detail: string;
  onPress?: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          minHeight: 60,
          padding: 10,
          borderRadius: 14,
          backgroundColor: t.hover,
          opacity: pressed ? 0.6 : 1,
        },
      ]}
    >
      <Badge kind={choice.kind} symbol={choice.symbol} />
      <View style={styles.grow}>
        <Body bold size={14} lines={2}>
          {title}
        </Body>
        <Body muted size={12} lines={2}>
          {detail}
        </Body>
      </View>
      {!!onPress && <ChevronRight size={15} color={t.muted} />}
    </Pressable>
  );
}

export function HoldingForm({ editor }: { editor: Extract<Editor, { type: 'holding' }> }) {
  const f = useFinance();
  const { data, store } = useWorkspace();
  const { service, update, remove } = useHoldings();
  const { accountId, original } = editor;
  const task = useSubmission();
  const [id] = useState(newId);
  const account = data.accounts.find((row) => row.id === accountId);
  const currency = accountCurrency(account);
  const owned = data.investment_holdings.filter((row) => row.account_id === accountId);
  const [choice, setChoice] = useState<Choice | null>(original ?? null);
  const [text, setText] = useState('');
  const [found, setFound] = useState<{ text: string; assets: AssetMatch[]; error: string }>({
    text: '',
    assets: [],
    error: '',
  });
  const [inLots, setInLots] = useState(!original || inWholeLots(original));
  const [quantity, setQuantity] = useState(() =>
    original
      ? showQuantity(
          inWholeLots(original) ? String(Number(original.quantity) / LOT) : original.quantity,
        )
      : '',
  );
  const [name, setName] = useState(original?.name ?? '');
  const startPrice = original?.price_source === 'manual' ? (original.price ?? '') : '';
  const [price, setPrice] = useState(startPrice);
  const startCost =
    original && original.cost_minor !== null
      ? amountText(original.cost_minor, currency) || '0'
      : '';
  const [cost, setCost] = useState(startCost);
  const [confirm, setConfirm] = useState(false);
  const query = text.trim();
  useEffect(() => {
    if (choice || query.length < 2 || !service) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      service.search(query, controller.signal).then(
        (assets) => {
          if (!controller.signal.aborted) setFound({ text: query, assets, error: '' });
        },
        (error) => {
          if (!controller.signal.aborted)
            setFound({
              text: query,
              assets: [],
              error: error instanceof Error ? error.message : 'Search isn’t working right now.',
            });
        },
      );
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, choice, service]);

  const lots = !!choice && tradesInLots(choice);
  const parsed = choice ? parseQuantity(quantity, choice.kind) : null;
  const existing =
    !original && choice
      ? owned.find((row) => row.kind === choice.kind && row.symbol === choice.symbol)
      : undefined;
  const manual =
    choice?.kind === 'custom' ||
    (!!choice && isFetched(choice) && !service && !original) ||
    (!!original &&
      isFetched(original) &&
      (!original.price || original.price_source === 'manual' || !service));
  const pick = (next: Choice) => {
    setChoice(next);
    if (next.kind === 'custom') setName(next.name);
  };
  const reads = !quantity
    ? lots
      ? '1 lot is 100 shares'
      : undefined
    : !parsed
      ? 'Enter a number, such as 0.0125'
      : `Reads as ${showQuantity(parsed)}${
          lots
            ? inLots
              ? ` lots (${showQuantity(String(Number(parsed) * LOT))} shares)`
              : ' shares'
            : choice?.kind === 'crypto'
              ? ' ' + assetCode(choice)
              : choice?.kind === 'security'
                ? ' shares'
                : ''
        }`;

  async function save() {
    if (!choice || !account) throw Error('Choose an asset first.');
    if (existing)
      throw Error(`${choice.name} is already in this account. Select it to change the amount.`);
    const title = choice.kind === 'custom' ? name.trim() : choice.name;
    const symbol =
      choice.kind === 'custom' && !original ? title.toUpperCase().slice(0, 25) : choice.symbol;
    if (!title || title.length > 100) throw Error('Enter a name up to 100 characters.');
    if (
      choice.kind === 'custom' &&
      owned.some((row) => row.id !== original?.id && row.kind === 'custom' && row.symbol === symbol)
    )
      throw Error('An asset with this name is already in this account.');
    const amount =
      parsed && lots && inLots ? parseQuantity(String(Number(parsed) * LOT), 'security') : parsed;
    if (!amount) throw Error('Enter how much you have, above zero.');
    const paid = cost.trim() ? parseMoney(cost, currency) : null;
    if (cost.trim() && paid === null)
      throw Error('Enter what you paid as an amount, or leave it blank.');
    // The first price is stored with a dot, so an untouched field is never read again.
    const typed = manual && price.trim() && price !== startPrice;
    const unit = typed ? parseUnitPrice(price, currency) : null;
    if ((typed && !unit) || (choice.kind === 'custom' && !price.trim()))
      throw Error('Enter a price above zero.');
    // Prices may have arrived while this form was open. Build on them unless the amounts changed too.
    const now =
      original && store.snapshot().data.investment_holdings.find((r) => r.id === original.id);
    const base =
      original &&
      now &&
      now.quantity === original.quantity &&
      now.cost_minor === original.cost_minor &&
      now.name === original.name &&
      now.updated_on === original.updated_on
        ? now
        : original;
    const row: Holding = {
      ...base,
      id: original?.id ?? id,
      account_id: accountId,
      kind: choice.kind,
      symbol,
      name: title,
      quantity: amount,
      cost_minor: paid,
      updated_on: today(),
      ...(unit
        ? {
            price: unit,
            price_currency: currency,
            rate: '1',
            priced_at: new Date().toISOString(),
            price_source: 'manual' as const,
          }
        : choice.kind === 'cash' && symbol === currency
          ? {
              price: '1',
              price_currency: currency,
              rate: '1',
              priced_at: new Date().toISOString(),
              price_source: 'manual' as const,
            }
          : {
              price: base?.price ?? null,
              price_currency: base?.price_currency ?? null,
              rate: base?.rate ?? null,
              priced_at: base?.priced_at ?? null,
              price_source: base?.price_source ?? null,
            }),
    };
    await store.save('investment_holdings', row, base);
    f.close();
    void update([accountId]);
  }
  const dirty = original
    ? quantity !==
        showQuantity(
          inWholeLots(original) && inLots
            ? String(Number(original.quantity) / LOT)
            : original.quantity,
        ) ||
      price !== startPrice ||
      cost !== startCost ||
      name !== original.name
    : !!quantity || !!price || !!cost;
  return (
    <Sheet
      title={original ? original.name : 'Add an asset'}
      onClose={f.close}
      locked={task.busy}
      dirty={dirty}
    >
      <View style={styles.stack} pointerEvents={task.busy ? 'none' : 'auto'}>
        <Body muted size={12}>
          {account?.name} · {currency}
        </Body>
        {!choice ? (
          <>
            {service ? (
              <Input
                label="Search"
                value={text}
                onChangeText={setText}
                placeholder="Bitcoin, BTC, BBCA…"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={40}
              />
            ) : (
              <Body muted size={13}>
                Live prices need a signed-in account. You can still add cash, or an asset with your
                own price.
              </Body>
            )}
            {query.length >= 2 &&
              (found.text !== query ? (
                <View style={styles.row}>
                  <ActivityIndicator size="small" />
                  <Body muted size={13}>
                    Searching…
                  </Body>
                </View>
              ) : found.error ? (
                <Body muted size={13}>
                  {found.error} You can still add it yourself below.
                </Body>
              ) : !found.assets.length ? (
                <Body muted size={13}>
                  Nothing found for “{query}”. You can add it yourself below.
                </Body>
              ) : (
                found.assets.map((asset) => (
                  <ChoiceRow
                    key={asset.kind + asset.symbol}
                    choice={asset}
                    title={asset.name}
                    detail={`${assetCode(asset)} · ${asset.detail}`}
                    onPress={() => pick(asset)}
                  />
                ))
              ))}
            <ChoiceRow
              choice={{ kind: 'cash', symbol: currency, name: 'Cash' }}
              title="Cash in this account"
              detail="Money you haven’t invested yet"
              onPress={() => pick({ kind: 'cash', symbol: currency, name: 'Cash' })}
            />
            <ChoiceRow
              choice={{ kind: 'custom', symbol: 'ASSET', name: query }}
              title="Add it yourself"
              detail="For assets without an online price"
              onPress={() => pick({ kind: 'custom', symbol: 'ASSET', name: query })}
            />
          </>
        ) : (
          <>
            {!original && (
              <>
                <ChoiceRow
                  choice={choice}
                  title={choice.kind === 'custom' ? 'Your own asset' : choice.name}
                  detail={
                    choice.kind === 'cash'
                      ? 'Not invested yet'
                      : choice.kind === 'custom'
                        ? 'You keep its price up to date'
                        : `${assetCode(choice)} · ${choice.detail}`
                  }
                />
                <Button quiet onPress={() => setChoice(null)}>
                  Choose something else
                </Button>
              </>
            )}
            {existing && (
              <Note>
                <Body size={13}>
                  {choice.kind === 'cash' ? choice.symbol + ' cash' : choice.name} is already in
                  this account. Select it in the list to change the amount.
                </Body>
              </Note>
            )}
            {choice.kind === 'custom' && (
              <Input label="Name" value={name} onChangeText={setName} maxLength={100} />
            )}
            {choice.kind === 'cash' && !original && (
              <Select
                label="Cash currency"
                value={choice.symbol}
                onChange={(code) =>
                  setChoice({
                    kind: 'cash',
                    symbol: code,
                    name: code === currency ? 'Cash' : code + ' cash',
                  })
                }
                options={(service
                  ? Object.entries(currencies)
                  : [[currency, currencies[currency]]]
                ).map(([value, label]) => ({ value, label: value + ' · ' + label }))}
              />
            )}
            {lots && (
              <Segments
                value={inLots ? 'lots' : 'shares'}
                onChange={(value) => setInLots(value === 'lots')}
                options={[
                  { value: 'lots', label: 'Count in lots' },
                  { value: 'shares', label: 'Count in shares' },
                ]}
              />
            )}
            <Input
              label={
                choice.kind === 'cash'
                  ? `Amount (${choice.symbol})`
                  : lots
                    ? inLots
                      ? 'Lots'
                      : 'Shares'
                    : 'How much you have'
              }
              value={quantity}
              onChangeText={setQuantity}
              hint={reads}
              keyboardType="decimal-pad"
              placeholder={choice.kind === 'crypto' ? '0.0125' : '10'}
            />
            {manual && (
              <Input
                label={`Price for one (${currencyLabel(currency)})`}
                value={price}
                onChangeText={setPrice}
                keyboardType="decimal-pad"
                hint={
                  choice.kind === 'custom'
                    ? undefined
                    : original?.price
                      ? 'Used until Yahoo Finance has a price'
                      : 'Yahoo Finance has no price for this yet'
                }
              />
            )}
            {choice.kind !== 'cash' && (
              <Input
                label={`What you paid in total (${currencyLabel(currency)}, optional)`}
                value={cost}
                onChangeText={setCost}
                keyboardType="decimal-pad"
                hint="Shows your gain or loss"
              />
            )}
            {!original && !owned.length && (
              <Body muted size={12}>
                This account’s estimate becomes the total of its assets, so add everything it holds,
                including cash.
              </Body>
            )}
            {original?.priced_at && isFetched(original) && (
              <Body muted size={12}>
                {showPrice(unitPrice(original)!, currency)} each
                {priceRoute(original, currency) && `, from ${priceRoute(original, currency)}`}.
                Amount checked on {dayLabel(original.updated_on)}.
              </Body>
            )}
            {!!task.error && <ErrorNote>{task.error}</ErrorNote>}
            {!confirm && (
              <Button busy={task.busy} disabled={!!existing} onPress={() => task.run(save)}>
                {original ? 'Save changes' : 'Add asset'}
              </Button>
            )}
            {original &&
              (!confirm ? (
                <Button
                  quiet
                  danger
                  icon={Trash2}
                  disabled={task.busy}
                  onPress={() => setConfirm(true)}
                >
                  Remove from this account
                </Button>
              ) : (
                <>
                  <ErrorNote>
                    {owned.length > 1
                      ? 'Remove this asset? Today’s account value becomes the total of what’s left. Earlier values stay as they were.'
                      : 'Remove this asset? It is the account’s last one, so the estimate stays as it is until you add another or update the valuation.'}
                  </ErrorNote>
                  <Button
                    secondary
                    danger
                    busy={task.busy}
                    onPress={() =>
                      task.run(async () => {
                        const now = store
                          .snapshot()
                          .data.investment_holdings.find((row) => row.id === original.id);
                        if (now) await remove(now);
                        f.close();
                      })
                    }
                  >
                    Remove asset
                  </Button>
                  <Button quiet disabled={task.busy} onPress={() => setConfirm(false)}>
                    Keep asset
                  </Button>
                </>
              ))}
          </>
        )}
      </View>
    </Sheet>
  );
}
