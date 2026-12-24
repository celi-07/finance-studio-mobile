import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform } from 'react-native';
import { websiteUrl } from '../data/public-config';
import { priceService, type PriceService } from '../data/prices';
import type { Holding } from '../domain/ledger';
import { useAuth } from './auth';
import { saveHoldingsValue, updateHoldingPrices, type PriceProblem } from './holding-prices';
import { useWorkspace } from './workspace';

const testWebsite = process.env.EXPO_PUBLIC_WEBSITE_URL;
type Holdings = {
  /** Null when this session can't look prices up, such as in the demo. */
  service: PriceService | null;
  updating: readonly string[];
  problems: Record<string, PriceProblem[]>;
  error: string;
  update: (accountIds: string[]) => Promise<void>;
  remove: (holding: Holding) => Promise<void>;
};
const Context = createContext<Holdings>(null!);
export const useHoldings = () => useContext(Context);

export function HoldingsProvider({ children }: { children: ReactNode }) {
  const { store } = useWorkspace();
  const { client, session, demo } = useAuth();
  const signedIn = !demo && !!session;
  const service = useMemo(
    () =>
      // The website accepts browser requests only from its own pages, so the web build needs its own server.
      testWebsite || (signedIn && Platform.OS !== 'web')
        ? priceService(testWebsite || websiteUrl, async () => {
            if (!signedIn) return null;
            const { data } = await client!.auth.getSession();
            if (!data.session) throw Error('Sign in again to look up prices.');
            return data.session.access_token;
          })
        : null,
    [client, signedIn],
  );
  const running = useRef(new Set<string>());
  const [updating, setUpdating] = useState<readonly string[]>([]);
  const [problems, setProblems] = useState<Record<string, PriceProblem[]>>({});
  const [error, setError] = useState('');
  async function update(accountIds: string[]) {
    const wanted = accountIds.filter((id) => !running.current.has(id));
    if (!wanted.length) return;
    wanted.forEach((id) => running.current.add(id));
    setUpdating([...running.current]);
    setError('');
    try {
      for (const id of wanted) {
        if (!service) {
          await saveHoldingsValue(store, id);
          continue;
        }
        const { failed, problem } = await updateHoldingPrices(store, service, id);
        setProblems((current) => ({ ...current, [id]: failed }));
        if (problem) setError(problem + ' Your last saved prices are still shown.');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Couldn’t update prices.');
    } finally {
      wanted.forEach((id) => running.current.delete(id));
      setUpdating([...running.current]);
    }
  }
  async function remove(holding: Holding) {
    await store.remove('investment_holdings', holding);
    // The asset is gone at this point, so a failure here must not look like a failed removal.
    await saveHoldingsValue(store, holding.account_id).catch(() =>
      setError('The asset was removed, but today’s total couldn’t be saved. Try Update prices.'),
    );
  }
  return (
    <Context.Provider value={{ service, updating, problems, error, update, remove }}>
      {children}
    </Context.Provider>
  );
}
