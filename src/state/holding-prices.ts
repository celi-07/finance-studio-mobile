import { fetchPrices, type PriceFailure, type PriceService } from '../data/prices';
import { holdingsValuation } from '../domain/holdings';
import { accountCurrency, newId, today, type Holding } from '../domain/ledger';
import type { WorkspaceStore } from './workspace-store';

export type PriceProblem = { id: string; reason: PriceFailure };

/** Saves today's account value from its assets, but only when every asset has a price. */
export async function saveHoldingsValue(store: WorkspaceStore, accountId: string, retry = true) {
  const { data } = store.snapshot();
  const account = data.accounts.find((row) => row.id === accountId);
  if (!account || account.archived || account.opening_date > today()) return false;
  const value = holdingsValuation(data, accountId, accountCurrency(account), newId());
  if (!value) return false;
  const existing = data.investment_valuations.find((row) => row.id === value.id);
  try {
    await store.save('investment_valuations', value, existing);
  } catch (error) {
    // Another device may have valued this account a moment ago. Read it, then try once more.
    if (!retry) throw error;
    await store.refresh();
    return saveHoldingsValue(store, accountId, false);
  }
  return true;
}

/** Updates one account's prices, then its value. */
export async function updateHoldingPrices(
  store: WorkspaceStore,
  service: PriceService,
  accountId: string,
) {
  const { data } = store.snapshot();
  const holdings = data.investment_holdings.filter((row) => row.account_id === accountId);
  const account = data.accounts.find((row) => row.id === accountId);
  if (!holdings.length || !account) return { failed: [] as PriceProblem[], problem: '' };
  const { updated, failed, problem } = await fetchPrices(
    service,
    holdings,
    accountCurrency(account),
  );
  // An amount may have changed, or an asset may be gone, since the lookup started.
  const latest = new Map(store.snapshot().data.investment_holdings.map((row) => [row.id, row]));
  const saves = await Promise.allSettled(
    updated.flatMap((row) => {
      const now = latest.get(row.id);
      if (!now) return [];
      const { price, price_currency, rate, priced_at, price_source } = row;
      const next: Holding = { ...now, price, price_currency, rate, priced_at, price_source };
      return [store.save('investment_holdings', next, now)];
    }),
  );
  const refused = saves.find((result) => result.status === 'rejected');
  if (refused) throw refused.reason;
  await saveHoldingsValue(store, accountId);
  return { failed, problem };
}
