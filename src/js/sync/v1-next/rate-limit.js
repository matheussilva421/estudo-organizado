export const RATE_LIMITED = 'V1_REMOTE_RATE_LIMITED';

export function rateLimitKey({ uid, generationId }) {
  return `v1-sync-rate-limit:${JSON.stringify([uid, generationId])}`;
}

export function readPersistedRateLimit(context) {
  try {
    const saved = JSON.parse(localStorage.getItem(rateLimitKey(context)));
    if (
      Number.isFinite(saved?.until) &&
      saved.until > 0 &&
      saved.until <= 8.64e15 &&
      Number.isSafeInteger(saved.attempts) &&
      saved.attempts > 0
    )
      return saved;
  } catch {
    /* storage unavailable */
  }
  return null;
}

export function isRateLimitError(error) {
  return (
    error?.code === RATE_LIMITED ||
    error?.code === 'resource-exhausted' ||
    error?.status === 429
  );
}

export function readRetryAfter(error, now = Date.now()) {
  const header =
    error?.headers?.get?.('Retry-After') ??
    error?.cause?.headers?.get?.('Retry-After');
  if (typeof header !== 'string') return undefined;
  const value = header.trim();
  const retryAt = /^\d+$/.test(value)
    ? now + Number(value) * 1000
    : Date.parse(value);
  return Number.isFinite(retryAt) && retryAt >= now ? retryAt : undefined;
}
