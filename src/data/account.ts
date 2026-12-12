/**
 * Accounts: where the account server is and the rules the game checks before
 * sending a request (the server, server/rules.mjs, is the authority).
 */

/** The live account server: the phone, through the portfolio-phone Cloudflare tunnel (server/README.md). */
export const ACCOUNT_API_LIVE = 'https://spikeline-api.ragingscout97.in';

/**
 * Account server address: VITE_ACCOUNT_API at build time, else the live
 * server for the website build. The single-file build that the automated
 * checks open has none (they pass `?api=` to a local server), so test runs
 * never touch real accounts. Empty = accounts unavailable: guests only.
 */
export const ACCOUNT_API_DEFAULT = (import.meta.env.VITE_ACCOUNT_API as string | undefined)
  ?? (import.meta.env.MODE === 'single' ? '' : ACCOUNT_API_LIVE);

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
