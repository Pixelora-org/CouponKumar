export interface TokenBucketOptions {
  ratePerSecond: number;
  capacity?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Refills `ratePerSecond` tokens, bursting up to `capacity`. */
export function createTokenBucket(options: TokenBucketOptions): { take: () => Promise<void> } {
  const rate = options.ratePerSecond;
  const capacity = options.capacity ?? rate;
  const now = options.now ?? (() => Date.now());
  const sleep =
    options.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        const timer = (globalThis as { setTimeout: (callback: () => void, delay: number) => unknown }).setTimeout;
        timer(resolve, ms);
      }));
  let tokens = capacity;
  let updatedAt = now();

  return {
    async take() {
      for (;;) {
        const current = now();
        tokens = Math.min(capacity, tokens + ((current - updatedAt) / 1000) * rate);
        updatedAt = current;
        if (tokens >= 1) {
          tokens -= 1;
          return;
        }
        const waitMs = Math.ceil(((1 - tokens) / rate) * 1000);
        await sleep(waitMs);
      }
    },
  };
}
