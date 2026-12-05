/**
 * Touch-device detection. A phone or tablet whose main pointer is a finger gets
 * the on-screen controls and a lighter render budget. `?touch=1` forces touch
 * mode (testing on desktop), `?touch=0` turns it off.
 */
export function isTouchDevice(search: string = location.search): boolean {
  const forced = new URLSearchParams(search).get('touch');
  if (forced === '1') return true;
  if (forced === '0') return false;
  return (navigator.maxTouchPoints ?? 0) > 0 && matchMedia('(pointer: coarse)').matches;
}
