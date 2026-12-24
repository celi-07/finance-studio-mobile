import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchPrices, priceService } from '../src/data/prices.ts';
import { cloudRepository } from '../src/data/repository.ts';
import { ConflictError } from '../src/data/concurrency.ts';
import { accountHoldings, assetCode, parseQuantity, showPrice } from '../src/domain/holdings.ts';
import { balances, emptyWorkspace, today } from '../src/domain/ledger.ts';
import { statementHtml } from '../src/domain/statement-html.ts';
import { updateHoldingPrices } from '../src/state/holding-prices.ts';
import { WorkspaceStore } from '../src/state/workspace-store.ts';

const holding = (id, extra = {}) => ({
  id,
  account_id: 'fund',
  kind: 'crypto',
  symbol: 'BTC',
  name: id,
  quantity: '0.0125',
  cost_minor: null,
  price: null,
  price_currency: null,
  rate: null,
  priced_at: null,
  price_source: null,
  updated_on: today(),
  ...extra,
});
const cash = holding('cash', { kind: 'cash', symbol: 'IDR', name: 'Cash', quantity: '500000' });
const account = {
  id: 'fund',
  name: 'Indodax',
  kind: 'investment',
  currency: 'IDR',
  opening_minor: 0,
  opening_date: '2026-01-01',
  archived: false,
};
const quote = (key) => ({
  key,
  ok: true,
  price: '46526.7',
  price_currency: 'USD',
  rate: '18442',
  priced_at: new Date().toISOString(),
});
async function setup(rows, extra = {}, wrap = (repository) => repository) {
  let data = {
    ...structuredClone(emptyWorkspace),
    accounts: [account],
    investment_holdings: rows,
    ...extra,
  };
  const saves = [];
  const store = new WorkspaceStore(
    wrap({
      load: async () => data,
      save: async (collection, row) => {
        saves.push([collection, row]);
        data = { ...data, [collection]: [...data[collection].filter((r) => r.id !== row.id), row] };
        return row;
      },
      remove: async () => {},
    }),
  );
  await store.refresh();
  return { store, saves };
}
const answers = (prices) => ({ search: async () => [], prices: async () => prices });
const coin = Math.round(0.0125 * 46526.7 * 18442) * 100;

test('updating prices saves every asset and then the account value', async () => {
  const { store } = await setup([holding('btc'), cash]);
  const result = await updateHoldingPrices(store, answers([quote('btc')]), 'fund');
  assert.deepEqual(result, { failed: [], problem: '' });
  const { data } = store.snapshot();
  assert.equal(data.investment_valuations[0].value_minor, coin + 50_000_000);
  assert.equal(data.investment_valuations[0].source, 'holdings');
  assert.equal(
    balances(data, '9999-99-99').find((r) => r.account.id === 'fund').value,
    coin + 50_000_000,
  );
  store.dispose();
});
test('a failed lookup keeps the last price, and an unpriced asset blocks the total', async () => {
  const { price, price_currency, rate, priced_at } = quote('btc');
  const old = holding('btc', { price, price_currency, rate, priced_at, price_source: 'yahoo' });
  const down = { search: async () => [], prices: async () => Promise.reject(Error('Offline.')) };
  const kept = await setup([old, cash]);
  const result = await updateHoldingPrices(kept.store, down, 'fund');
  assert.deepEqual(result, { failed: [{ id: 'btc', reason: 'unavailable' }], problem: 'Offline.' });
  assert.equal(
    kept.store.snapshot().data.investment_holdings.find((r) => r.id === 'btc').price,
    price,
  );
  assert.equal(kept.store.snapshot().data.investment_valuations[0].value_minor, coin + 50_000_000);
  const none = await setup([old, holding('solo', { symbol: 'SOLO' })]);
  const missing = answers([quote('btc'), { key: 'solo', ok: false, reason: 'not_found' }]);
  assert.equal(
    (await updateHoldingPrices(none.store, missing, 'fund')).failed[0].reason,
    'not_found',
  );
  assert.deepEqual(none.store.snapshot().data.investment_valuations, []);
  kept.store.dispose();
  none.store.dispose();
});
test('an amount edited while prices are loading is never overwritten', async () => {
  const { store } = await setup([holding('btc')]);
  const slow = {
    search: async () => [],
    prices: async () => {
      const now = store.snapshot().data.investment_holdings[0];
      await store.save('investment_holdings', { ...now, quantity: '2' }, now);
      return [quote('btc')];
    },
  };
  await updateHoldingPrices(store, slow, 'fund');
  const [row] = store.snapshot().data.investment_holdings;
  assert.deepEqual([row.quantity, row.price], ['2', '46526.7']);
  store.dispose();
});
test('a value saved by another device at the same moment is read and replaced', async () => {
  let first = true;
  const { store } = await setup([cash], {}, (repository) => ({
    ...repository,
    save: async (collection, row, original) => {
      if (collection === 'investment_valuations' && first) {
        first = false;
        await repository.save(collection, { ...row, id: 'elsewhere', value_minor: 1 });
        throw new ConflictError();
      }
      return repository.save(collection, row, original);
    },
  }));
  await updateHoldingPrices(store, answers([]), 'fund');
  const values = store.snapshot().data.investment_valuations;
  assert.deepEqual(
    [values.length, values[0].id, values[0].value_minor],
    [1, 'elsewhere', 50_000_000],
  );
  store.dispose();
});
test('only codes and a currency leave the app, with the session', async () => {
  const calls = [];
  const service = priceService(
    'https://site.test',
    async () => 'token',
    async (url, init) => {
      calls.push([url, init]);
      return Response.json(init.method ? { prices: [quote('btc')] } : { assets: [] });
    },
  );
  await fetchPrices(service, [holding('btc', { cost_minor: 99 }), cash], 'IDR');
  await service.search('bank central', new AbortController().signal);
  assert.equal(calls[0][0], 'https://site.test/api/prices');
  assert.equal(calls[0][1].headers.Authorization, 'Bearer token');
  assert.deepEqual(JSON.parse(calls[0][1].body), {
    currency: 'IDR',
    assets: [{ key: 'btc', kind: 'crypto', symbol: 'BTC' }],
  });
  assert.equal(calls[1][0], 'https://site.test/api/prices?search=bank%20central');
  const refused = priceService(
    'https://site.test',
    async () => null,
    async () => Response.json({ error: 'Sign in again to look up prices.' }, { status: 401 }),
  );
  await assert.rejects(refused.search('btc', new AbortController().signal), /Sign in again/);
  const stuck = priceService(
    'https://site.test',
    async () => null,
    (_, { signal }) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
    20,
  );
  await assert.rejects(stuck.search('btc', new AbortController().signal), /Couldn’t reach/);
});
test('the app loads before the assets table exists, but not when another one is missing', async () => {
  const client = (broken) => ({
    from(name) {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        limit: () => query,
        then: (done) =>
          done(
            name === broken
              ? { data: null, error: { code: 'PGRST205', message: '' } }
              : { data: [], error: null },
          ),
      };
      return query;
    },
  });
  assert.deepEqual(
    (await cloudRepository(client('investment_holdings'), 'u').load()).investment_holdings,
    [],
  );
  await assert.rejects(cloudRepository(client('accounts'), 'u').load());
});
test('amounts read the way people type them, and the PDF lists the assets', () => {
  for (const [text, kind, expected] of [
    ['0,125', 'crypto', '0.125'],
    ['1.250', 'crypto', '1.25'],
    ['1.250', 'security', '1250'],
    ['1,250.50', 'cash', '1250.5'],
    ['0', 'crypto', null],
    ['1e5', 'crypto', null],
  ])
    assert.equal(parseQuantity(text, kind), expected, text);
  assert.equal(assetCode({ kind: 'crypto', symbol: 'UNI7083' }), 'UNI');
  assert.equal(showPrice(858045401.4, 'IDR'), 'Rp\u00a0858.045.401');
  const { key: _key, ok: _ok, ...price } = quote('btc');
  const workspace = {
    ...structuredClone(emptyWorkspace),
    accounts: [account],
    investment_holdings: [holding('<b>', { ...price, price_source: 'yahoo' })],
  };
  assert.equal(accountHoldings(workspace, 'fund', 'IDR').total, coin);
  const html = statementHtml(workspace, today().slice(0, 7), 'IDR', 'Investments');
  assert.match(html, /Assets in Indodax/);
  assert.match(html, /&lt;b&gt;[^<]*BTC\/USD converted to IDR/);
  assert.doesNotMatch(statementHtml(workspace, '2026-01', 'IDR', 'Investments'), /Assets in/);
});
