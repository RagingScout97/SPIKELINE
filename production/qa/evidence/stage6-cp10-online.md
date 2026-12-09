# Stage 6 CP10: Online polish

## CP9 hitboxes applied to online shot validation (`src/net/hitcheck.ts`)
Clients decide their own hits and the host checks the claims.

**Before:** the host accepted any claimed zone as long as the point was within a 1.1 m cylinder around the victim's feet. A client could report a body shot as a headshot.

**Now:**
- The host records each character's full pose: position, facing, crouch and how the weapon is held.
- A hit point must lie on the victim's posed hitboxes, as used offline, at one of its poses in the last 0.6 s (0.3 m allowance).
- The claimed zone stands only if the point is within 0.1 m of that zone's box. Otherwise the host uses the lowest zone the point is on.
- Results: a chest point claimed as head is counted as body; standing head height on a crouched victim is a miss; the crouched head counts as head (unit tests).

## Host movement validation (`src/net/movecheck.ts`, `MOVE_CHECK` in `src/data/netcheck.ts`)
**Before:** the only check was "moved more than 2 m plus 3× run speed".

**Now** each client pose report must pass three checks:
- **Speed:** a distance budget refilled at run speed × haste × 1.35, with a 5 m burst for dashes and bunched packets. A one-off 0.3 m slack covers rounding; it is not granted again each report.
- **Noclip:** no solid geometry between the last accepted and the new position at 1 m height.
- **Climb:** a 3.5 m burst for jumps and knock-ups, refilled at 6 m/s (ramp climbing at run speed is about 4.6 m/s).

A report that fails is dropped and the host puts the player back (teleport counter).

Two loopholes in the first version were caught by the tests:
1. The host clamped the time between reports to 0.05 s while reports come every 1/30 s, so it effectively allowed about 12 m/s. It now uses the real time between reports.
2. The slack was granted on every report, worth about 9 m/s of free movement.

Unit tests (`tests/unit/net/movecheck.test.ts`):
- Never rejected: honest running, with 4-packet bursts, with haste, and a dash followed by a jump onto a crate.
- Caught: 1.8× speed hack, walking through a wall, flying up.
- The online e2e asserts zero movement rejections during real client movement.

## Agents online
Snapshots now carry each character's agent (field 17; `NET_VERSION` is now 3, so mismatched builds are refused). Clients dress remote players in their agent's kit. The e2e checks that the client sees the host as Phantom.

CP8 tracers and flashes from the held model's muzzle work for remote players too: the client already runs the same `tracer` event path.

## Real-internet test
`tests/integration/internet.spec.ts` (opt-in: `INTERNET=1`):
- Two separate browser contexts meet through the public PeerJS broker by room code (real internet signalling + STUN).
- They connect over a real WebRTC data channel with no loopback relay, start a TDM match and sync.
- The guest walks; the host sees the movement, with zero movement rejections.
- Passed on 2026-12-09. Screenshots: `stage6-cp10-internet-host.png`, `stage6-cp10-internet-guest.png`.
- **Not verified:** both peers ran on one machine, so NAT traversal between two different home networks still needs a manual two-device test. If a strict NAT blocks it, a TURN relay is the fix.

## Not covered
Sustained hovering at a constant height is not detected; only rising is.
