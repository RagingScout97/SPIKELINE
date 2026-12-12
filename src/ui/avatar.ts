/** HTML for a profile picture (an emblem or an agent portrait) in a round frame. */
import { agentById } from '../data/agents';
import type { AvatarDef } from '../data/progression';
import { agentArt } from './agentArt';

/** A round avatar `px` pixels across. */
export function avatarHtml(a: AvatarDef, px: number, extraClass = ''): string {
  const cls = `av ${extraClass}`.trim();
  if (a.art.kind === 'agent') {
    const ag = agentById(a.art.agentId);
    const url = agentArt(a.art.agentId);
    return `<span class="${cls} av-agent" style="--av:${px}px;--avc:${ag?.color ?? '#888'}" aria-hidden="true">${url ? `<img src="${url}" alt="">` : ''}</span>`;
  }
  return `<span class="${cls}" style="--av:${px}px;background:${a.art.bg};color:${a.art.fg}" aria-hidden="true"><svg viewBox="0 0 48 48">${a.art.svg}</svg></span>`;
}
