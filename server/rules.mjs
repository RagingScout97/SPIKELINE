/**
 * Account rules: the server is the authority on these. The game checks the
 * same rules (src/data/account.ts) only to show errors before a request.
 */

/** Usernames: 3-16 letters, digits or underscores; unique ignoring case. */
export const USERNAME_RE = /^[A-Za-z0-9_]{3,16}$/;
/** Names guests are given in rooms ("Guest 1"...) can't be registered. */
const RESERVED_RE = /^(guest|bot|admin|host|player)\d*$/i;

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 72;

const DAY = 24 * 60 * 60 * 1000;
/**
 * Wait before the next username change, by how many changes were made
 * already: the first change can be made at once, then 1 day, 3 days, and
 * 15 days for every change after that.
 */
export const RENAME_COOLDOWNS_MS = [0, 1 * DAY, 3 * DAY, 15 * DAY];

/** Sessions last 60 days. */
export const SESSION_TTL_MS = 60 * DAY;

/** Published maps: per account, and size of one map file. */
export const MAX_MAPS_PER_USER = 25;
export const MAX_MAP_BYTES = 256 * 1024;
export const MAP_NAME_RE = /^[\p{L}\p{N} _.,'()!&#+\-]{1,32}$/u;

/** Stats reports: one per match, at most one every 20 s, with sane totals. */
export const STAT_KINDS = ['online', 'bots'];
export const STAT_MIN_GAP_MS = 20 * 1000;
export const STAT_MAX_PER_MATCH = 150;

/** Error text for a username, or null if it is valid. */
export function usernameError(name) {
  if (typeof name !== 'string' || !USERNAME_RE.test(name)) return 'Usernames are 3-16 letters, digits or _';
  if (RESERVED_RE.test(name)) return 'That name is reserved';
  return null;
}

/** Error text for a password, or null if it is valid. */
export function passwordError(pw) {
  if (typeof pw !== 'string' || pw.length < PASSWORD_MIN) return `Passwords need at least ${PASSWORD_MIN} characters`;
  if (pw.length > PASSWORD_MAX) return `Passwords can be at most ${PASSWORD_MAX} characters`;
  return null;
}

/** When the next username change is allowed (ms epoch); 0 = now. */
export function nextRenameAt(changes, lastChangedAt) {
  const wait = RENAME_COOLDOWNS_MS[Math.min(changes, RENAME_COOLDOWNS_MS.length - 1)];
  return wait === 0 || !lastChangedAt ? 0 : lastChangedAt + wait;
}
