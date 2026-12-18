# Rail Yatra — multiplayer-ready architecture decision

Date: 19 December 2026

## Decision

Ship a robust offline-first single-player simulator now. Do not label local records as multiplayer, and do not introduce a permanent network bill until a real multiplayer mode is approved and there is an authenticated backend.

The client is being prepared around four boundaries:

1. **Presentation** — DOM/HUD, cockpit overlays, menus, touch/keyboard controls and accessibility. UI emits intent; it does not own authoritative score or physics.
2. **Simulation** — fixed-step train physics, route, signals, timetable, station state, passenger comfort and scoring. This remains deterministic where practical and can later run behind a server adapter.
3. **Session / meta** — mission definitions, career progression, checkpoints, local leaderboard, train consist and run lifecycle. Persistent records are versioned and validated.
4. **Transport / services** — currently local-only. A future multiplayer adapter may use WebSocket for lobby/session events and a compact state stream; no socket or matchmaking service is active in this release.

## Future 4-player contract

- A server-issued session ID, protocol version and simulation build hash are required before joining.
- The server owns match membership, role/seat assignment, start/end state, score, currency, unlocks and all state-changing commands.
- Clients send intent commands (throttle notch, brake notch, horn, door request, route vote), never authoritative positions, scores or wallet mutations.
- Simulation runs on a fixed tick (target 20 Hz initially); clients interpolate snapshots and predict only local presentation.
- Every command carries player ID, sequence number, tick, idempotency key and protocol version. Reject stale, duplicate, out-of-turn and post-finish commands.
- Persist a compact event log/checkpoint for reconnect, dispute review and replay. Resume must revalidate account/session authorization.
- Reconnect grace period, heartbeat timeout, bounded queues, per-account rate limits, server-side validation and report/abuse hooks are mandatory.
- Version negotiation allows old active sessions to finish while new sessions use a newer protocol. Never silently mix incompatible simulation builds.

## Multiplayer mode recommendation

Start with a cooperative 2–4 player crew session, not four trains competing on the same track:
- Loco pilot controls traction and braking.
- Assistant monitors signals, speed restrictions and vigilance.
- Guard handles station readiness and passenger boarding.
- Dispatcher proposes route/platform decisions.

This creates meaningful coordination without requiring a huge open world or high-frequency player-vs-player physics. A later 2v2/FFA mode can reuse the same authoritative session service.

## Cost and release gates

- Keep single-player fully playable with airplane mode and no account.
- Add online play only after a backend is selected, per-session cost caps and abuse controls are defined, and privacy/retention rules are published.
- Do not upload local career data automatically. A future sync must be opt-in and authenticated.
- Before public multiplayer: load test four clients per session, packet loss/reconnect tests, stale command rejection, deterministic replay checks, server-authoritative scoring tests and a cost test at target concurrency.

## Current implementation boundary

The current branch adds offline mission/career progression, local leaderboard, station checkpoints for fixed routes, and custom single/double-heading locomotive consists and coach/wagon counts with mass-sensitive acceleration/braking. It does **not** implement online matchmaking, remote leaderboards, accounts, WebSocket transport or server authority. Those require a backend and must not be simulated with fake online UI.
