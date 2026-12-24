import type { Currency, Holding } from '../domain/ledger';

// Matches the website's lib/price-server.ts, which looks prices up on Yahoo Finance.
export type PriceFailure = 'not_found' | 'no_rate' | 'unavailable';
type PriceResult =
  | {
      key: string;
      ok: true;
      price: string;
      price_currency: string;
      rate: string;
      priced_at: string;
    }
  | { key: string; ok: false; reason: PriceFailure };
export type AssetMatch = {
  kind: 'crypto' | 'security';
  symbol: string;
  name: string;
  detail: string;
};
export type PriceService = {
  search(text: string, signal: AbortSignal): Promise<AssetMatch[]>;
  prices(
    currency: Currency,
    assets: { key: string; kind: Holding['kind']; symbol: string }[],
  ): Promise<PriceResult[]>;
};
export const failureText: Record<PriceFailure, string> = {
  not_found: 'Yahoo Finance has no price for this',
  no_rate: 'no exchange rate to this account’s currency',
  unavailable: 'Yahoo Finance didn’t answer',
};

export function priceService(
  website: string,
  getToken: () => Promise<string | null>,
  send: typeof fetch = fetch,
  timeoutMs = 25_000,
): PriceService {
  async function ask<T>(path: string, init: RequestInit = {}, outer?: AbortSignal): Promise<T> {
    const token = await getToken();
    const controller = new AbortController();
    const stop = () => controller.abort();
    if (outer?.aborted) stop();
    outer?.addEventListener('abort', stop);
    const timer = setTimeout(stop, timeoutMs);
    try {
      const response = await send(website + '/api/prices' + path, {
        ...init,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
      }).catch(() => {
        throw Error('Couldn’t reach the price service. Check your connection.');
      });
      const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
      if (!response.ok || !body)
        throw Error(body?.error ?? 'Couldn’t get prices. Try again in a moment.');
      return body;
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', stop);
    }
  }
  return {
    search: async (text, signal) =>
      (
        await ask<{ assets: AssetMatch[] }>(
          '?search=' + encodeURIComponent(text),
          undefined,
          signal,
        )
      ).assets,
    prices: async (currency, assets) =>
      (
        await ask<{ prices: PriceResult[] }>('', {
          method: 'POST',
          body: JSON.stringify({ currency, assets }),
        })
      ).prices,
  };
}

/** Fetches every price it can. Assets that fail keep the price they had. */
export async function fetchPrices(service: PriceService, holdings: Holding[], currency: Currency) {
  const wanted = holdings.filter((row) => row.kind !== 'custom');
  const local = wanted.filter((row) => row.kind === 'cash' && row.symbol === currency);
  const remote = wanted.filter((row) => !local.includes(row));
  const now = new Date().toISOString();
  const updated: Holding[] = local.map((row) => ({
    ...row,
    price: '1',
    price_currency: currency,
    rate: '1',
    priced_at: now,
    price_source: 'manual',
  }));
  const failed: { id: string; reason: PriceFailure }[] = [];
  let problem = '';
  if (remote.length) {
    let prices: PriceResult[] = [];
    try {
      prices = await service.prices(
        currency,
        remote.map((row) => ({ key: row.id, kind: row.kind, symbol: row.symbol })),
      );
    } catch (error) {
      problem = error instanceof Error ? error.message : 'Couldn’t get prices.';
    }
    for (const row of remote) {
      const found = prices.find((price) => price.key === row.id);
      if (found?.ok)
        updated.push({
          ...row,
          price: found.price,
          price_currency: found.price_currency,
          rate: found.rate,
          priced_at: found.priced_at,
          price_source: 'yahoo',
        });
      else failed.push({ id: row.id, reason: found?.ok === false ? found.reason : 'unavailable' });
    }
  }
  return { updated, failed, problem };
}
