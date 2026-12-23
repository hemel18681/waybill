/**
 * Limits are set once from config at start-up and read by the throttler per request,
 * so tests can raise them without touching decorators.
 */
let strictLimit = 10;
let defaultLimit = 120;

export function setRateLimits(limits: { perMinute: number; strictPerMinute: number }) {
  defaultLimit = limits.perMinute;
  strictLimit = limits.strictPerMinute;
}

/** Sign-in, password changes and test store checkouts: the routes worth guessing or abusing. */
export const strictRateLimit = () => strictLimit;
export const defaultRateLimit = () => defaultLimit;
