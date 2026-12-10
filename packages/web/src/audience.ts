/** Typed, fail-open-for-UX adapter. Only the CSP-authorised bootstrap can send. */
type EventName = 'search_used' | 'browse_used' | 'play' | 'pause' | 'stop' | 'copy_code' | 'export_code' | 'share_code' | 'load_ready' | 'load_error' | 'player_error';
interface Metrics {
  event(name: EventName, data: Record<string, string | number>): void;
  catalogue(ids: string[]): void;
  transport(name: 'play' | 'pause' | 'stop'): void;
  song(id: string): void;
  clock(fn: () => number | null): void;
  checkpoint(): void;
  rebase(): void;
}
declare global { interface Window { strudelifyMetrics?: Metrics } }
function safe(fn: (m: Metrics) => void) { try { if (window.strudelifyMetrics) fn(window.strudelifyMetrics); } catch { /* analytics must never affect the app */ } }
export const audience = {
  event: (name: EventName, data: Record<string, string | number>) => safe(m => m.event(name, data)),
  catalogue: (ids: string[]) => safe(m => m.catalogue(ids)),
  song: (id: string) => safe(m => m.song(id)),
  transport: (name: 'play' | 'pause' | 'stop') => safe(m => m.transport(name)),
  clock: (fn: () => number | null) => safe(m => m.clock(fn)),
  checkpoint: () => safe(m => m.checkpoint()),
  rebase: () => safe(m => m.rebase()),
};
export const durationBucket = (milliseconds: number) => milliseconds < 1000 ? 'lt1s' : milliseconds < 3000 ? '1-3s' : milliseconds < 10000 ? '3-10s' : '10s+';
export const resultBucket = (count: number) => count === 0 ? '0' : count <= 5 ? '1-5' : count <= 12 ? '6-12' : '13+';
