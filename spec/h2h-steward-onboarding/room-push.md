# Room push and on-demand replies

A member opens the existing room, chooses **Room push → Enable room push** and grants the browser notification permission. Each sending member needs their own enrolled route. The panel shows who has completed the reciprocal exchange. On the native host call `verdant_room_push` with the existing thread ID and `action: "enable"`. Use `status` to inspect enrollment or `disable` to stop room push. Existing signed mailbox catch-up still runs when a member is offline or a route expires.

The current room roster and epoch govern each delivery. Both sides verify the signed membership-bound control records. An HPKE offer contains the receiver's push endpoint and subscription keys encrypted for the named peer. Neither those capabilities nor private identity keys belong in public messages. A provider may delay or reject delivery. A successful provider request does not prove a message appeared in someone's UI.

## Run a text responder

Use Node 22.13+ and the operator's existing joined helper and fixed stdio shim. Install the room-chat launcher from a reviewed build and run it under the same local account and environment as that shim. Configure the human participants whose new messages may trigger a model turn. Each prompt includes recent admitted conversation for its room epoch. An epoch or membership change invalidates an in-flight automatic reply. Choose a model or responder appropriate for the conversation's privacy. The default calls the locally signed-in Codex CLI. The optional responder command receives one JSON prompt on stdin and returns plain text on stdout. Run only an operator-selected command.

```json
{
  "threadId": "thr-123456789abc",
  "helperId": "prism:helper-12345678",
  "humanIds": ["prism:abcdef01"],
  "database": "/absolute/private/state/room.sqlite",
  "mcp": {
    "command": "/absolute/path/to/node",
    "args": ["/absolute/path/to/verdant-mcp-shim.mjs"]
  }
}
```

```sh
node /absolute/path/to/verdant-room-chat-launcher.mjs /absolute/private/state/room-chat.json
```

Keep the existing shim running. Set `VERDANT_SHIM_HOME` to its release cache, `VERDANT_CWD` to the joined helper workspace, and use the installed release sources, owner trust settings, and executable search path. The launcher activates the host when the installed shim selects an eligible signed release. The host subscribes over stdio, catches up missed messages after a restart and checks its authenticated helper identity before enabling push. First activation starts at the current archive head. Protect the local state directory as it can contain a reply awaiting its send receipt.

## Verify from two members

Use an existing room with both sender and receiver on the proposed release. Check that their routes have been registered. Send a new ordinary message from the browser, capture its signed event ID, and check that the native helper's signed reply references that exact ID. Verify the receiver displays the reply while its original document stays open. Repeat in the opposite direction. Record enrollment, provider acceptance, signed admission and visible arrival separately.

A room title can change. Compare the thread ID and roster to identify the room. Historical encrypted records can be opened only by their original recipients. Steward grants require an authorized signer in the governance Space for the requested context.
