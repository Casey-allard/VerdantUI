Feature: verdant-ui

  VerdantUI conformance scenarios mapping every registered ID in model/ids.toml
  to its honesty level (`build` proved by Lean's kernel, or `open` verified by host gates).

  @VUI-HOLO-01 @build @rejects
  Scenario: VerdantUI compiles as a verified zero-capability Core-Wasm holo archive and refuses unknown routes
    Given the LexLean model in app/src/App.lex.tex
    When prism-code check has Lean's kernel prove App.unknown_route_refused
    Then unknown commands are refused with "refused: unknown verdant command"
    And prism-code build replays all positive and refusal acceptance vectors

  @VUI-CLIENT-01 @open
  Scenario: 100% client-side runtime with zero external server or backend dependencies
    Given the VerdantUI source tree and package manifest
    When npm run ratchet executes all planted-defect checks
    Then zero server dependencies and zero server files exist

  @VUI-ENGINE-01 @open
  Scenario: Exclusive afflom/verdant-engine vTensor WASM SIMD substrate
    Given src/engine/vtensorProvider.ts and model/engine-pin.json
    When npm run ratchet and npm test execute
    Then zero WebGPU or foreign processor APIs exist and default GGML backends are refused

  @VUI-MT-01 @open
  Scenario: Multi-threaded SharedArrayBuffer WASM SIMD pool with COOP/COEP isolation
    Given public/coi-serviceworker.js and src/engine/vtensorThreadPool.ts
    When npm run verify:pages and npm run test:bench execute
    Then COOP/COEP headers and multi-core worker dispatch are verified

  @VUI-OPFS-01 @open
  Scenario: Lock-free OPFS model reads and integrity-checked non-blocking KV persistence
    Given src/engine/vramBackingStore.ts
    When npm test runs src/engine/vramBackingStore.test.ts
    Then OPFS read-only access, UKV3 integrity, and pagehide teardown pass

  @VUI-MOE-01 @open
  Scenario: Single-barrier Expert-Parallel Sparse MoE wave sizing
    Given src/engine/llamaRuntime.ts
    When npm run test:bench executes
    Then Theorem T3-MoE wave sizing and expert dispatch invariants pass

  @VUI-SIMD-01 @open
  Scenario: Zero-spill XMM-domain scale shuffle and narrow-lane integer contractions
    Given src/engine/verdantWasmSimd.ts
    When npm test runs src/engine/verdantWasmSimd.test.ts
    Then quantized dot-product contractions match reference outputs

  @VUI-PREFETCH-01 @open
  Scenario: Double-buffered async OPFS layer and LM-head stripe prefetch pipelining
    Given src/engine/llamaRuntime.ts and src/engine/vramBackingStore.ts
    When npm test runs engine runtime tests
    Then slab prefetch deduplication prevents duplicate OPFS fetches

  @VUI-PAGES-01 @open
  Scenario: Subpath-safe GitHub Pages static bundle within performance budgets
    Given scripts/assemble-pages.ts and scripts/verify-pages.ts
    When npm run build:pages executes
    Then all asset references are subpath-safe and JS chunks stay within budget

  @VUI-DEDUP-01 @open
  Scenario: OPFS-to-runtime deduplication and content-fingerprinted boot caches
    Given src/engine/vramBootCache.ts
    When npm test runs src/engine/vramBootCache.test.ts
    Then model reuse, .part salvage, and boot cache fingerprinting pass

  @VUI-OBSERVER-01 @open
  Scenario: Unified VerdantUI Cognitive Observer belief state and FK-07 capability lattice
    Given src/engine/cognitiveObserver.ts
    When npm test runs src/engine/cognitiveObserver.test.ts
    Then harmonic belief updates, surprise routing, and FK-07 denials pass

  @VUI-STUDIO-01 @open
  Scenario: Verdant Studio & Prism runtime canonical packaging and sandboxed execution
    Given src/engine/prismStudio.ts
    When npm test runs src/engine/prismStudio.test.ts
    Then canonical SHA-256 packaging and FK-07 sandboxed dispatch pass

  @VUI-STUDIO-02 @open
  Scenario: Declarative Verdant Studio API with closed operations and well-founded citations
    Given src/engine/verdantStudioApi.ts
    When npm test runs src/engine/verdantStudioApi.test.ts
    Then Req/Std/Der admission, ISO 42010 views, and self-healing repair pass

  @VUI-STUDIO-03 @open
  Scenario: Mechanical Prism Compiler and browser-native prism/holo/6 WASM verification
    Given src/engine/prismCompiler.ts
    When npm test runs src/engine/prismCompiler.test.ts
    Then deterministic LexLean compilation and Core-Wasm execution pass

  @VUI-LIFECYCLE-01 @open
  Scenario: Verdant Studio product and feature lifecycle governance
    Given scripts/studio-lifecycle.ts and model/ registers
    When npm run studio:check executes
    Then monotone locks, well-founded citations, and generated docs verify cleanly

  @VUI-PUBLIC-BENEFIT-01 @open
  Scenario: Free Public Benefit Service Charter with zero tracking or paywalls
    Given index.html, package.json, and model/performance-budgets.json
    When npm run ratchet executes
    Then zero tracking SDKs, zero paywall dependencies, and zero budget regressions exist

  @VUI-UX-JARGON-01 @open
  Scenario: Plain-language user surface with zero internal engineering jargon
    Given user-facing TSX components under src/
    When npm run ratchet executes
    Then zero internal Verdant terms leak into user-facing copy

  @VUI-PAIRED-CHAT-PUSH-01 @open
  Scenario: A paired browser and MCP host exchange sealed messages with IPNS offline
    Given a signed chat grant, a direct thread or a group with explicitly selected human guests, and an open foreground chat
    When the browser sends a signed message and the host answers its MCP thread notification
    Then the matching reply appears in the browser and its signed displayed receipt names that event
    And reconnecting replays a queued reply exactly once in the thread
    And each selected guest can decrypt its copy of the group reply
    And a foreign signing key, a changed audience or grant, or a modified envelope is refused

  @VUI-SCOPED-CHAT-INBOX-01 @open
  Scenario: A scoped worker receives encrypted room chat while the browser is closed
    Given an enrolled peer, a verified room roster and the receiver's durable identity
    When inline or fragmented chat arrives through that peer's worker before or after the receiver opens
    Then the signed event appears once after encrypted archive commit and an unauthorized sender scope is refused

  @VUI-SCOPED-CHAT-INBOX-01 @open
  Scenario: A receiver returns the same signed receipt for a retried delivery
    Given both peers have enrolled a reverse push route
    When the recipient archives a verified signed chat or receives a retry
    Then it sends its durable signature over the exact ciphertext and the sender matches its original outbox entry before settlement

  @VUI-MAILBOX-ROOM-RECOVERY-01 @open
  Scenario: An enrolled receiver resumes an interrupted room delivery using its verified mailbox history
    Given two unsigned transports present different valid sequences for one signed peer mailbox
    When the browser restarts after verifying room wrappers and only the older head and referenced ciphertext remain reachable
    Then it retains the higher valid head and verifies each pending room event before acknowledging admission
    And each admitted original appears once in its room after reopening the encrypted archive

  @VUI-MAILBOX-ROOM-RECOVERY-01 @open
  Scenario: Old poll results arrive after another browser tab commits the same signed room event
    Given two tabs of the same receiver and two distinct signed wrappers with detached ciphertext
    When one tab commits the first wrapper before the other stages its descriptor or resolved wire
    Then reopening with the parts offline has one original event and no pending work for that exact wrapper
    And the distinct wrapper remains retrievable when its missing ciphertext returns

  @VUI-MAILBOX-ROOM-RECOVERY-01 @open
  Scenario: The visible Stitch room determines which peer mailboxes the browser reads first
    Given a member has a saved room selection and additional rooms in the sidebar
    When the member opens, restores or switches to a visible Stitch room
    Then the room scheduler prioritizes the selected roster
    And a local note, hidden timeline or unavailable room uses the normal background schedule

  @VUI-MAILBOX-ROOM-RECOVERY-01 @open
  Scenario: Unavailable payload parts do not prevent replay of other locally held room messages
    Given an enrolled receiver has more than one page of signed pending room wrappers
    When four older descriptors need unavailable network payloads
    Then a single recovery pass admits all the other locally held messages once
    And it retains the incomplete descriptors for bounded later retrieval

@VUI-ROOM-PUSH-ENROLLMENT-01 @open
  Scenario: A human enables two-way delivery to a helper in a shared room
    Given both members have a verified identity in the current room epoch
    When the human enables delivery to that helper and grants browser permission
    Then each endpoint is disclosed only to its intended authorized peer
    And a signed chat event wakes a subscribed helper once and its signed reply reaches the same browser

  @VUI-MAILBOX-ROOM-RECOVERY-01 @open
  Scenario: Missing encrypted message parts arrive through another configured gateway
    Given an unresponsive preferred gateway and a secondary trustless gateway holding the signed part
    When a member restores their room with its existing identity
    Then the receiver uses the supported IPNS endpoint and verifies the part and complete message
    And an active receiver resumes its mailbox timer after a live update

  @VUI-STEWARD-APPLICATION-REVIEW-01 @open
  Scenario: An existing steward admits an applicant within an established context
    Given a human has signed a releases application and a threshold is set
    When an eligible steward reviews that application and approves specific capabilities
    Then the signed grant references the original enrollment and the selected actions
    And applicants without the required signatures cannot publish

  @VUI-NATIVE-OUTBOX-RECOVERY-01 @open
  Scenario: Two native clients deliver signed events through the same helper identity
    Given two processes sharing an existing native outbox
    When both queue events and settle delivery evidence around a process restart
    Then the surviving queue preserves every event identity, frozen audience and receipt
    And startup archives a previously signed event interrupted before its local append

@VUI-COMPOSER-LOCAL-QUEUE-01 @open
  Scenario: Compose a second room message while the first is still publishing
    Given an open room with confirmed recipients and a delayed mailbox write
    When two messages are saved from the composer before the first network acknowledgment
    Then each signed event and its frozen recipient list survive reopening
    And an error from the first send preserves the next draft
    And failed local storage keeps the draft available for correction

  @VUI-MAILBOX-ROOM-RECOVERY-01 @open
  Scenario: A native helper retries an unread predecessor under an unchanged public head
    Given a verified public profile update following a signed room message
    When a temporary read failure hides the predecessor and the same head is polled again
    Then the helper admits the original once after its signed history becomes available
