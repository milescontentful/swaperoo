import { isRateLimit, isServerTrouble } from './errors';

/** Free plans allow 7 requests a second. Staying under that leaves room for people working in the space. */
const SPACING_MS = 160;
const MAX_TRIES = 6;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Spaces out requests and tries again when Contentful asks us to slow down. */
export class RequestQueue {
  private nextSlot = 0;

  constructor(
    private readonly spacing = SPACING_MS,
    private readonly backoff = 1000,
  ) {}

  /** Only reads are repeated after a server error, because a failed save may in fact have gone through. */
  async send<T>(kind: 'read' | 'write', request: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      const now = Date.now();
      const at = Math.max(now, this.nextSlot);
      this.nextSlot = at + this.spacing;
      if (at > now) await wait(at - now);
      try {
        return await request();
      } catch (e) {
        const again = isRateLimit(e) || (kind === 'read' && isServerTrouble(e));
        if (!again || attempt >= MAX_TRIES) throw e;
        const pause = this.backoff * 2 ** (attempt - 1) * (0.75 + Math.random() / 2);
        this.nextSlot = Math.max(this.nextSlot, Date.now() + pause);
      }
    }
  }
}
