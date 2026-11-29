# VerdantUI Owner Decisions

> Generated mechanically by `npm run studio:publish` from `model/owner-decisions.json`. Do not edit by hand.

## DEC-001 (2026-11-25)

- **Requirements:** `REQ-CLIENT-ONLY`
- **Decision:** "We will only ever support the client-side implementation of VerdantUI. There will never be a server outside of the VerdantUI client runtime."

## DEC-002 (2026-11-25)

- **Requirements:** `REQ-VERDANT-ENGINE-ONLY`, `REQ-NO-WEBGPU`
- **Decision:** "Verdant studio will never make use of WebGPU or any processor API outside of verdant-engine."

## DEC-003 (2026-11-25)

- **Requirements:** `REQ-PAGES-CD`, `REQ-FAST-PIPELINE`
- **Decision:** "We need each push to main to publish to github pages. We need to make sure that the repo stays optimized, so that the development pipeline is not slowed down by validation overhead."

## DEC-004 (2026-11-25)

- **Requirements:** `REQ-STUDIO-RATCHET`
- **Decision:** "We'll work towards the strict model of Verdant Studio using a version of the Verdant ratchet."

## DEC-005 (2026-11-25)

- **Requirements:** `REQ-MULTITHREAD-PERF`
- **Decision:** "We are dedicated to the highest possible performance; lowest latency, highest throughput implementation. The multi-threaded implementation is required. We are committed to robust and scalable solutions."

## DEC-006 (2026-11-25)

- **Requirements:** `REQ-STUDIO-HARNESS`
- **Decision:** "Verdant Studio will also be an agent harness in VerdantUI, so that Verdant Apps can be created, published, and managed in VerdantUI. We'll work on the Verdant Studio harness after we refine the VerdantUI implementation."

## DEC-007 (2026-11-26)

- **Requirements:** `REQ-FREE-PUBLIC-BENEFIT`
- **Decision:** "VerdantUI must be a best-in-class AI service that will provide a Free Public Benefit Service. The implementation of Verdant UI must be maintained to the highest standards including performance standards."

## DEC-008 (2026-11-26)

- **Requirements:** `REQ-STUDIO-LIFECYCLE`, `REQ-AUTO-RELEASE`
- **Decision:** "We must implement VerdantUI using Verdant Studio, so that we can maintain a healthy product lifecycle including the lifecycle of VerdantUI features, so that we can automate releases and upgrades and other aspects of software publishing."

## DEC-009 (2026-11-26)

- **Requirements:** `REQ-PROCEDURAL-PRISM-WEIGHTS`, `REQ-SPARSE-MEDIA-ACTIVATION`
- **Decision:** "The entire Verdant Prism must be procedurally synthesized from the Verdant Studio, so that VerdantUI is only used to route weights onto the Verdant Prism."

## DEC-010 (2026-11-26)

- **Requirements:** `REQ-POSSESSION-MODEL`, `REQ-NON-LEAKING-BOUNDARY`
- **Decision:** "We need to establish the user model within the VerdantUI unified model, so that the User can possess its parts of VerdantUI... The Observer also possesses the User in the same way... VerdantUI will route to external sources and must not leak any weights between contexts when it is sending information."

## DEC-011 (2026-11-26)

- **Requirements:** `REQ-ZERO-USER-JARGON`
- **Decision:** "We do not expose verdant constructs such as the Observer or other technical jargon to the user of VerdantUI."

## DEC-012 (2026-11-26)

- **Requirements:** `REQ-ZERO-USER-TUNABLES`, `REQ-COHERENT-MULTIMODAL-SENSES`
- **Decision:** "Take all jargon and bloat out of VerdantUI. Do not introduce a bunch of tunables to the user. Users are not going to be uploading their own weights or models. Coherent multi-modal models enabled by verdant-engine improve the performance of VerdantUI."

## DEC-013 (2026-11-26)

- **Requirements:** `REQ-AUTO-MEDIATYPE-INFERENCE`, `REQ-PRISM-BACKED-TOOL-CALLS`
- **Decision:** "Instead of exposing more clutter in the UI/UX such as the mediatype selection buttons, the model will select these for the user based on the user's natural language input. When a model attempts a tool-call, the tool called will be a prism. If no prism exists to meet the model's requirement, the model can create a prism, so that it can use its Prism to perform the task of its tool-call."

## DEC-014 (2026-11-26)

- **Requirements:** `REQ-UNIFIED-EXPERT-BASIS`, `REQ-GLOBAL-MEDIATYPE-GALLERIES`, `REQ-SPACES-AS-PRISMS`
- **Decision:** "Artifacts are saved to galleries by mediatype and then further categorized from there... Spaces have content and a view of their content. Each Space is a Verdant Prism. All parts of VerdantUI including its language, vision, image, audio, user, and all other models and content are experts and their weights in the VerdantUI unified model. The VerdantUI training basis is never static, so it grows its knowledge and skills as needed."

## DEC-015 (2026-11-26)

- **Requirements:** `REQ-SELF-SIMILAR-PRISM-UI`, `REQ-OBSERVER-PROCEDURAL-SYNTHESIS`
- **Decision:** "Every part of VerdantUI is a natural language interface with a rendering (preview) panel, and a toggle to switch from the preview to the details of the Prism. VerdantUI itself must be a Verdant Prism and all of its parts must also be Verdant Prisms. VerdantUI and all of its parts must be rendered by the Observer using procedural synthesis."

## DEC-016 (2026-11-27)

- **Requirements:** `REQ-PRISM-GENERATION`
- **Decision:** "We dont need more UI options. VerdantUI is a natural language interface that renders content to its user. The Observer must make use of Verdant Studio to generate its output. We have these language, audio, image, and video models in VerdantUI, so that their weights can be routed into a Verdant Prism in its procedural synthesis."

## DEC-017 (2026-11-27)

- **Requirements:** `REQ-PERF-STABILITY-OPTIMIZATION`, `REQ-PRISM-GENERATION`
- **Decision:** "Continue to refine the plan with a focus on performance and stability, so that all work is focused on optimizing VerdantUI performance, stability, and functionality."

## DEC-018 (2026-11-27)

- **Requirements:** `REQ-SELF-SIMILAR-PRISM-UI`, `REQ-OBSERVER-PROCEDURAL-SYNTHESIS`, `REQ-PRISM-GENERATION`
- **Decision:** "VerdantUI needs to be a Verdant Prism itself — one Verdant Prism runtime instance rendered by the Observer and maintained by Verdant Studio so navigating between parts never interrupts inference, with cross-modal associative weights and progressive full-fidelity reconciliation."

## DEC-019 (2026-11-27)

- **Requirements:** `REQ-PERF-STABILITY-OPTIMIZATION`, `REQ-PRISM-GENERATION`, `REQ-OBSERVER-PROCEDURAL-SYNTHESIS`
- **Decision:** "Post-v0.11.0 refinement and cleanup: eliminate 120ms root re-render storms and redundant Tropical layout solves, add 64-token KV page-boundary checkpointing and MessageChannel yields, promote SDXS-512 neural renders to 100% primary display with lean IndexedDB revisions and live VLM Vision QA, and execute the exact verified 610-tensor SDXS-512 UNet and 19-layer residual TAESD on native F16/Q8_0 WASM SIMD with zero-bloat OPFS/GGUF CLIP BPE."

## DEC-020 (2026-11-27)

- **Requirements:** `REQ-DEDUP-CAS`, `REQ-UNBOUNDED-OBSERVER-STREAMING`, `REQ-USER-CONTENT-STREAMS`, `REQ-OFFLINE-ONLY-MODE`
- **Decision:** "VerdantUI is not bound by any intelligence or cognitive ceiling: replace arbitrary upfront 4B downloads and Local AI buttons with a first-visit browser-streaming acknowledgment, a hidden unmanaged demand-first System Stream with regimented 3-tier CAS deduplication, continuous Observer intent and quality-budget sensing from immediate and global user context, uncluttered catalog-organized opt-in Content Streams with user-added streams and zero-cutoff Prism ingestion, and an Offline-Only Mode toggle in Settings."

## DEC-021 (2026-11-28)

- **Requirements:** `REQ-PRISM-REBASE`, `REQ-EXPLICIT-REFUSAL-ONLY`, `REQ-HIGH-OTEL-LOW-DEPS`, `REQ-DIRECT-MAIN`
- **Decision:** "Rebase VerdantUI directly on main onto afflom/verdant-studio's Prism-first discipline so VerdantUI and all its parts are Lean-verified Verdant Prisms (verdant-ui.holo) with zero silent fallbacks, high W3C OTEL observability, zero added dependencies, mechanical surface/WCAG/facet gates, and automated browser evaluation."

## DEC-022 (2026-11-28)

- **Requirements:** `REQ-SELF-RUNTIME`, `REQ-DISTRIBUTED-INSTANCES`, `REQ-VERDANT-BOOTSTRAP`, `REQ-OBSERVABILITY`
- **Decision:** "Host VerdantUI in the same mirror-only distributed way as afflom/verdant-studio and afflom/verdant-engine (VE-80..VE-84) so GitHub is only a mirror and VerdantUI browsers, phones, and local hosts actively participate in bootstrapping Verdant with Lean-proved Instance/Contributor/Mirror/Relay governance, STCH2_RS 4-of-8 shards, OPFS custody, WebRTC verdant-kernel-v1 peer exchange, offline-first PWA precaching, and W3C OTLP/JSONL observability."

## DEC-023 (2026-11-28)

- **Requirements:** `REQ-STUDIO-API-ONLY`, `REQ-CATALOG-PIN-V1`, `REQ-SELF-EXTENDING-GENERATORS`
- **Decision:** "All subsequent VerdantUI generation and management operates exclusively through the closed Verdant Studio API without GitHub interaction or general workspace programming; missing MediaType generators (such as design-tokens and ui-surface) are proposed, verified, and admitted through the Studio API itself, and VerdantUI emits strict verdant/catalog-pin/1 (VE-86) catalog pins with zero relay/mirror/URL fields."

## DEC-024 (2026-11-28)

- **Requirements:** `REQ-REALTIME-VERDANT-COMM`, `REQ-FRAME-LOADED-UI`, `REQ-ZERO-RELOAD-PARTS`
- **Decision:** "Communication with VerdantUI must happen directly through Verdant in real time on the published site, and all parts of VerdantUI must receive real-time updates without reloading because VerdantUI is loaded dynamically through its Blank Frame rather than statically."

## DEC-025 (2026-11-28)

- **Requirements:** `REQ-MESSAGING-PLATFORM`, `REQ-AGENT-AS-CONTACT`, `REQ-UNIVERSAL-THREADS`
- **Decision:** "VerdantUI implements a modern messaging platform as its primary interface (replacing the single-bot chat UI and moving threads out of Settings), supporting human-to-human, machine-to-machine, and machine-to-human threads across single-participant (1-way), 2-way, and N-way topologies, with the VerdantUI agent available as a contact that can be added to any thread."

## DEC-026 (2026-11-28)

- **Requirements:** `REQ-SPACES-SHARED-CONTEXT`, `REQ-SPACE-CONTACT-DEGREES`, `REQ-SPACE-MULTI-THREAD`
- **Decision:** "Spaces act as shared context containers that hold many messaging threads and arbitrary gallery content contributed by their members, scoped explicitly to Private (not shared), 1st-degree contacts (direct contacts), or 2nd-degree contacts (contacts and contacts-of-contacts)."
