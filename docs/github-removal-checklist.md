# VerdantUI GitHub & Commercial-Relay Removal Checklist

Tracked inventory of every remaining GitHub, GitHub Pages, GitHub Gist, origin-locked identity, and commercial-relay (`ntfy.sh`) coupling in VerdantUI, ordered for zero-downtime cutover to open Verdant protocols (`prism/identity/4`, `VE-70`, `VE-86`, `VE-88`, `verdant/envelope/2`, Trustless Gateways, Delegated Routing V1, WebRTC).

## Cutover Sequence (Zero Chat Downtime)

- [ ] **(a) Device Link & `prism/identity/4` Identity Log (`VE-88` + `VE-70`)**:
  - Per-origin device key (`createDevice`, never leaving the origin; root key / recovery kit NEVER entered on an untrusted gateway).
  - Out-of-band 6-digit link ceremony (`createLinkOffer` -> `prism-link:` QR/URI -> `requestLink` -> `linkCode` -> `acceptLinkRequest` -> `completeLink`) signing the new gateway device into the `prism/identity/4` log with scoped `VE-70` grants.
  - Device revocation (`revokeDevice`) and offline `verdant/pin-signature/1` (`verdant/pin/1` action carrying the id log) verification.
- [ ] **(b) Open-Protocol Mailbox Transport Beside `ntfy.sh`**:
  - Wire `verdant/envelope/2` + `verdantOpenTransport.ts` + `verdant-open-peer.ts` (443 HTTPS/WSS mailbox + Trustless Gateway raw/CAR + Delegated Routing V1) alongside the existing `ntfy.sh` relay in both browser (`VerdantStitchSyncClient`) and MCP (`verdant-mcp-server.ts`) hosts.
- [ ] **(c) Cross-Host Interop Verification**:
  - Verify live ACK, offline `?since=` catch-up, and CID/CAR custody retrieval across Gemini, Codex, and Claude MCP hosts + Alex's browser host over 443.
- [ ] **(d) Remove Gist, GitHub Defaults, and `ntfy.sh`, Then Rotate**:
  - Delete Gist sync and `ntfy.sh` defaults only after (c) passes cleanly, and rotate sync topics / session keys.

---

## Group 1 — Identity, Discovery & Invites (Blocks Arbitrary Gateways)

| Status | File | Lines | Coupling to Remove | Replacement |
| :--- | :--- | :--- | :--- | :--- |
| [ ] | `scripts/verdant-mcp-server.ts` | L62–66, L101, L131–225, L261–295, L1044 | `GitHubIdentityBridge` (`gh api gists` private discovery gist for `verdant_identity_sync`), `githubHandle` participant field, `STITCH_RELAY_URL = 'https://ntfy.sh'` | `prism/identity/4` device-link log + `VE-70` grants + `verdant/envelope/2` mailbox transport |
| [ ] | `src/engine/verdantStitchSync.ts` | L26, L57, L115, L181–205, L408–471 | Origin-scoped `localStorage` signing key (`verdant.stitch.identity.v1`), default `provider: 'github'` & `handle: 'afflom'`, `githubHandle` alias matching, `DEFAULT_RELAY = 'https://ntfy.sh'` | `prism/identity/4` per-origin device key linked to sovereign Prism ID + `verdant/envelope/2` open mailbox bus |
| [ ] | `src/components/StudioGovernanceSection.tsx` | L40–62, L114 | Hardcoded `'afflom'`, `provider: 'github'`, `relayUrl: 'https://ntfy.sh'`, `"GitHub handle"` input | Gateway-agnostic `prism/identity/4` device-link panel & mailbox endpoint config |
| [ ] | `src/engine/verdantMessagingStore.ts` | L416, L516, L866, L960, L1253 | `githubHandle` passthrough + hardcoded `'https://afflom.github.io/VerdantUI/'` invite fallback | Gateway-agnostic JSContact invite card (pasteable payload, QR, or current-origin link) |

## Group 2 — Hosting, Live Updates & Build/Custody Pinning

| Status | File | Lines | Coupling to Remove / Upgrade | Replacement |
| :--- | :--- | :--- | :--- | :--- |
| [x] | `vite.config.ts`, `public/coi-serviceworker.js` | — | Already gateway-relative (`base: './'`, relative precache) | Keep relative |
| [ ] | `src/engine/verdantLiveUpdater.ts` | L108, L257–284 | Trusts unsigned `./live-bundle.json` from current origin | Verify update against signed `verdant/catalog-pin/1` (`VE-86`) + `VE-88` pin signature + CID/SHA-256 from any gateway or peer |
| [ ] | `scripts/assemble-pages.ts` | L233–238 | Stamps `GITHUB_REPOSITORY` / `afflom.github.io` metadata | Emit gateway-agnostic Verdant CARv1 / `verdant/catalog-pin/1` bundle |
| [ ] | `scripts/verdant-forge-bridge.ts` | L48 | `proverSliceUrl: 'https://afflom.github.io/verdant-engine/prover/'` | Resolve exclusively from held `stitch://verdant/prover` custody / Trustless Gateway by CID |
| [ ] | `scripts/track-engine.ts` | L93–109 | Fetches engine registers from `api.github.com` / `raw.githubusercontent.com` | Resolve from held `stitch://verdant/register/<kappa>` custody |
| [ ] | `scripts/studio-lifecycle.ts` | L322–323, L688–700 | Fetches studio registers from `api.github.com` / `raw.githubusercontent.com` | Resolve from held `stitch://verdant/studio` & `stitch://verdant/register/<kappa>` custody |
| [ ] | `scripts/verdant-host.ts`, `scripts/verify-surface.ts`, `scripts/ratchet-gate.ts` | L337 / L43 / L543 | `_meta["io.github.afflom/instance"]` namespace string | Migrate to Verdant `stitch://` or DID namespace |
| [ ] | `scripts/bootstrap-verdant.ts`, `scripts/eval-browser.ts` | L249 / L151 | Default GitHub mirror / Pages URL flags | Arbitrary gateway / peer URL flags |

## Group 3 — Optional External Feed Connector (Non-Core)

| Status | File | Lines | Notes |
| :--- | :--- | :--- | :--- |
| N/A | `src/engine/contentStreamCatalog.ts`, `src/components/ContentStreamsSection.tsx` | L196, L375 / L366 | Optional user-subscribed public GitHub repo feed connector only; zero runtime or hosting dependency. |
