# Release and verify paired chat push

An approved helper and its browser thread can exchange signed, encrypted messages over the local MCP process. An MCP client can wake on a thread update, generate a reply, and call `verdant_thread_send`. The browser sends a separate signed receipt when the reply row intersects the viewport in a visible document.

## What the release steward signs

1. After merge, commit the next release version on `main`. Use a version newer than the one currently served so installed shims can discover the update. From the release maintainer’s checkout, call `verdant_ui_release_propose` with the steward’s release `threadId` and a `why` explaining the paired chat change. The tool runs the release gates, records any generated proof-session commit, and returns a proposal card.
2. Review the complete `proposalDigest` on that card. Its format is `verdantui-v<VERSION>@<40-hex-release-commit>+mcp.sha256-<64-hex-runtime-sha256>`. Compare the commit to `git rev-parse HEAD` **after** proposal generation. Compare the runtime hash to both `dist/live-bundle.json` at `mcp.sha256` and `shasum -a 256 dist/mcp/verdant-mcp.mjs`.
3. A human using a pinned release-steward P-256 identity selects **Approve** on that proposal. This signs a Verdant approval event whose data contains `decision: "grant"` and the exact `proposalDigest`. Use this **approval event’s ID** as `approvalEventId` in `verdant_ui_publish`, with `stage: "production"` and `includeGitHubMirror: true`.
4. Verify the hosted `live-bundle.json` advertises the new version and runtime SHA-256, the served `mcp/verdant-mcp.mjs` hashes to that value, and `mcp/release-grant.json` carries the matching signed approval. The registered shim verifies the grant and runtime when it loads the release.

## Existing-tab acceptance

Launch the registered MCP from its already-joined helper directory with `VERDANT_CHAT_PUSH_THREAD` set to the approved direct thread ID, `VERDANT_CHAT_PUSH_PORT=47831`, and `VERDANT_MCP_POLL_MS=0`. On initialize, the client should see `capabilities.experimental["verdant/paired-chat-push"].threadId`. Subscribe to `verdant://thread/<THREAD_ID>` with the helper’s `viewerPrismId` and handle `notifications/resources/updated`.

Load the published build in the existing Verdant tab and append `#chat-push=<THREAD_ID>&port=47831` to its base URL. Allow the hosted origin’s local-network connection if Chrome prompts. With **Helper connected** visible, send a message. Check that the MCP client receives its event ID, returns a reply with `replyToEventId`, and receives `_meta.delivery = "displayed"` for the exact reply event shown in the tab.

## Regression evidence

Run `VERDANT_TEST_CHROME="$CHROME" npm run test:paired-chat-push` with `CHROME` set to a Chromium executable. The test uses disposable identities and the normal messaging component. During development, replacing the browser’s direct `postPairedChat` call with a rejected promise while IPNS was unavailable made the first Send assertion fail with `AggregateError: All promises were rejected`. Restoring the call passed the browser, reconnect, and receipt checks.
