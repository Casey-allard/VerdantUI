# Release and verify paired chat push

An approved helper and its browser thread can exchange signed, encrypted messages over the local MCP process. An MCP client can wake on a thread update, generate a reply, and call `verdant_thread_send`. The browser sends a separate signed receipt when the reply row intersects the viewport in a visible document.

## What the release steward signs

1. Apply the reviewed changes to the release checkout and commit the version to publish. In the releases Space proposal, bind the final source commit, version and MCP runtime SHA-256 to the revision selected for release.
2. Record the twelve project gate results on that exact revision. Each refiner agrees to it and a refiner promotes it for the release steward.
3. The authorized human releases steward signs the promoted revision. Pass that signed event’s ID as `signatureEventId` to `verdant_ui_publish` for the production Pages mirror. Verify the hosted version, the served MCP runtime SHA-256 and the signed release grant.

## Existing-tab acceptance

Launch the registered MCP from its already-joined helper directory with `VERDANT_CHAT_PUSH_THREAD` set to the approved direct thread ID, `VERDANT_CHAT_PUSH_PORT=47831`, and `VERDANT_MCP_POLL_MS=0`. On initialize, the client should see `capabilities.experimental["verdant/paired-chat-push"].threadId`. Subscribe to `verdant://thread/<THREAD_ID>` with the helper’s `viewerPrismId` and handle `notifications/resources/updated`.

Load the published build in the existing Verdant tab and append `#chat-push=<THREAD_ID>&port=47831` to its base URL. Allow the hosted origin’s local-network connection if Chrome prompts. With **Helper connected** visible, send a message. Check that the MCP client receives its event ID, returns a reply with `replyToEventId`, and receives `_meta.delivery = "displayed"` for the exact reply event shown in the tab.

For an owner and helper sharing a thread with additional people, both endpoints must select the same people explicitly. Append a `with=<GUEST_PRISM_ID>` query parameter to the fragment for each additional human. Set `VERDANT_CHAT_PUSH_GUESTS` on the MCP host to the same comma-separated IDs. A change in membership disables this route until both endpoints choose the new audience. The local owner and helper exchange immediate notifications. Other members receive their encrypted copies through Verdant’s regular transport. A successful local receipt records visibility in the owner’s tab.

## Regression evidence

Run `VERDANT_TEST_CHROME="$CHROME" npm run test:paired-chat-push` with `CHROME` set to a Chromium executable. The test uses disposable identities and the normal messaging component. During development, replacing the browser’s direct `postPairedChat` call with a rejected promise while IPNS was unavailable made the first Send assertion fail with `AggregateError: All promises were rejected`. Restoring the call passed the browser, reconnect, and receipt checks.
