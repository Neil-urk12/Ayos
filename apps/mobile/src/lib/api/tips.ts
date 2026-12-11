import { api, poll, type Unsubscribe } from './client';

/** A tip. `audience` is a Safety tips tab, or 'all' for every tab. */
export type TipDoc = {
  id: string;
  audience: string;
  order: number;
  icon: string;
  category: string;
  title: string;
  body: string;
};

/** Calls back with every tip, and again when they change. */
export function watchTips(
  onChange: (tips: TipDoc[]) => void,
  onError: (error: Error) => void,
): Unsubscribe {
  // Tips rarely change; check every 10 minutes.
  return poll(() => api<TipDoc[]>('GET', '/tips'), onChange, onError, 10 * 60_000);
}
