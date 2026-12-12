/**
 * Accounts: where the account server is and the rules the game checks before
 * sending a request (the server, server/rules.mjs, is the authority).
 */

/**
 * Account server address. Set at build time (VITE_ACCOUNT_API) or with
 * `?api=` on the page (tests). Empty = accounts unavailable: guests only.
 */
export const ACCOUNT_API_DEFAULT = (import.meta.env.VITE_ACCOUNT_API as string | undefined) ?? '';

export const ACCOUNT = {
  /** localStorage key for the session token. */
  storageKey: 'spikeline.session',
  /** Same as the server's USERNAME_RE. */
  usernameRe: /^[A-Za-z0-9_]{3,16}$/,
  passwordMin: 8,
  passwordMax: 72,
  /** A request that takes longer than this fails. */
  timeoutMs: 8000,
  /** Matches shorter than this are not reported (quits, test starts). */
  minMatchSeconds: 30,
} as const;

/** Name used for a guest in a room: Guest 1, Guest 2... */
export const GUEST_PREFIX = 'Guest';
