Feature: verdant-ui-hosting

  Lean-proved hosting, mirror-only release governance, linked agent contributor standing,
  2-stage Stitch sealed relay MCP admission, and 5-journey ISO 9241-11/210 design parity
  aligned with afflom/verdant-studio and afflom/verdant-engine (VE-82..VE-84).

  @VUI-HOST-01 @build @rejects
  Scenario: GitHub is strictly a mirror and never accepted as the sole runtime host
    Given VerdantUI.Instance in app/src/VerdantUI/Instance.lex.tex
    When prism-code check proves refuses_github_mirror_only and accepts_browser_or_phone_host
    Then github-only hosting is refused with "refused: github is mirror only"

  @VUI-HOST-02 @build @rejects
  Scenario: Only instances of the same Prism ID synchronize directly
    Given VerdantUI.Instance in app/src/VerdantUI/Instance.lex.tex
    When prism-code check proves same_prism_id_sync_allowed and cross_prism_id_sync_refused
    Then cross-identity sync is refused with "refused: cross prism-id sync forbidden"

  @VUI-HOST-03 @build @rejects
  Scenario: Private user data is readable only by its owner while shared data is readable
    Given VerdantUI.Instance in app/src/VerdantUI/Instance.lex.tex
    When prism-code check proves private_data_owner_only and shared_data_readable
    Then reading another owner's private data is refused with "refused: private data owner only"

  @VUI-HOST-04 @build @rejects
  Scenario: Shared catalogs refuse publishing private content
    Given VerdantUI.Instance in app/src/VerdantUI/Instance.lex.tex
    When prism-code check proves catalog_publish_refuses_private
    Then publishing private content to a catalog is refused with "refused: catalog requires shared content"

  @VUI-HOST-05 @build @rejects
  Scenario: Verdant history and service pins require canonical stitch://verdant/ URIs
    Given VerdantUI.Instance in app/src/VerdantUI/Instance.lex.tex
    When prism-code check proves pin_uri_requires_stitch_verdant_prefix
    Then non-Verdant pin URIs are refused with "refused: pin requires stitch://verdant/ uri"

  @VUI-CONTRIB-01 @build @rejects
  Scenario: Linked agent standing is required before coordination or change approvals
    Given VerdantUI.Contributor in app/src/VerdantUI/Contributor.lex.tex
    When prism-code check proves linked_agent_has_standing, unlinked_agent_refused, unlinked_pair_never_sends, and only_maintainer_decides_approval
    Then unlinked agents are refused with "refused: unlinked agent"

  @VUI-MIRROR-01 @build @rejects
  Scenario: Only the maintainer publishes to the GitHub mirror and only when all local gates pass
    Given VerdantUI.Mirror in app/src/VerdantUI/Mirror.lex.tex
    When prism-code check proves only_maintainer_publishes_mirror, failed_gate_holds_mirror, zero_gates_holds_mirror, and all_gates_passed_cuts_mirror_release
    Then non-maintainer mirror publishing is refused with "refused: only maintainer publishes mirror"

  @VUI-MIRROR-02 @build @rejects
  Scenario: Failed or zero local gates hold any mirror release
    Given VerdantUI.Mirror in app/src/VerdantUI/Mirror.lex.tex
    When prism-code check proves failed_gate_holds_mirror and zero_gates_holds_mirror
    Then failed mirror gates are refused with "refused: mirror gates failed"

  @VUI-RELAY-01 @build @rejects
  Scenario: Stitch sealed relay holds incomplete messages until fully assembled
    Given VerdantUI.Relay in app/src/VerdantUI/Relay.lex.tex
    When prism-code check proves assembled_verified_relay_admits_signed_call and incomplete_frames_held
    Then incomplete relay frames are refused with "refused: relay not assembled"

  @VUI-RELAY-02 @build @rejects
  Scenario: Stitch sealed relay refuses delivery when any verification factor is unverified
    Given VerdantUI.Relay in app/src/VerdantUI/Relay.lex.tex
    When prism-code check proves unverified_factor_refused
    Then unverified relay checks are refused with "refused: relay checks unverified"

  @VUI-RELAY-03 @build @rejects
  Scenario: Signed MCP transport refuses wrong audience, replayed nonces, stale windows, and ungranted scopes
    Given VerdantUI.Relay in app/src/VerdantUI/Relay.lex.tex
    When prism-code check proves wrong_audience_refused, replay_nonce_refused, stale_60s_window_refused, and ungranted_scope_refused
    Then wrong MCP audience is refused with "refused: wrong mcp audience"

  @VUI-DESIGN-01 @build
  Scenario: ISO 9241-210 human-centred design cycle closes across all four clause 7 activities
    Given VerdantUI.Gui in app/src/VerdantUI/Gui.lex.tex
    When prism-code check proves design_cycle_closes
    Then context, requirements, solutions, and evaluation form one closed iterative cycle

  @VUI-KERNEL-01 @build @rejects
  Scenario: The kernel is keyless and refuses signed kernel records (VE-85)
    Given VerdantUI.Kernel in app/src/VerdantUI/Kernel.lex.tex
    When prism-code check proves signed_kernel_refused and keyless_genesis_admitted
    Then signed kernel records are refused with "refused: kernel is keyless"

  @VUI-KERNEL-02 @build @rejects
  Scenario: The kernel's only maintainer is the Verdant Observer (REQ-KERNEL-MAINTAINER / VS-287)
    Given VerdantUI.Kernel in app/src/VerdantUI/Kernel.lex.tex
    When prism-code check proves non_observer_maintainer_refused
    Then non-observer maintainers are refused with "refused: kernel maintainer must be observer"

  @VUI-KERNEL-03 @build @rejects
  Scenario: Kernel admission requires passing Observer checks and linear PROV-O lineage
    Given VerdantUI.Kernel in app/src/VerdantUI/Kernel.lex.tex
    When prism-code check proves failed_checks_refused and forked_or_unverified_successor_refused
    Then failed verification checks are refused with "refused: kernel verification failed"

  @VUI-STUDIO-API-01 @build @rejects
  Scenario: Studio API generates Prisms only from admitted MediaType generators
    Given VerdantUI.StudioApi in app/src/VerdantUI/StudioApi.lex.tex
    When prism-code check proves unadmitted_generator_refused and admitted_generator_produces_prism
    Then unadmitted generators are refused with "refused: generator not admitted"

  @VUI-STUDIO-API-02 @build @rejects
  Scenario: Proposing a new MediaType generator requires linked standing plus citation, schema, and probe
    Given VerdantUI.StudioApi in app/src/VerdantUI/StudioApi.lex.tex
    When prism-code check proves unlinked_agent_proposal_refused and generator_proposal_requires_citation_schema_and_probe
    Then incomplete generator proposals are refused with "refused: proposal requires citation schema and probe"

  @VUI-STUDIO-API-03 @build @rejects
  Scenario: Promoting staged proposals requires maintainer grant, valid BLAKE3 digest, and passing checks
    Given VerdantUI.StudioApi in app/src/VerdantUI/StudioApi.lex.tex
    When prism-code check proves proposal_promotion_requires_maintainer_grant and proposal_promotion_requires_valid_digest_and_checks
    Then non-maintainer promotion is refused with "refused: only maintainer grants promotion"

  @VUI-STUDIO-API-04 @build @rejects
  Scenario: Application composition refuses any unverified part
    Given VerdantUI.StudioApi in app/src/VerdantUI/StudioApi.lex.tex
    When prism-code check proves app_composition_refuses_unverified_part
    Then unverified composed parts are refused with "refused: unverified composed part"

  @VUI-CATALOG-PIN-01 @build @rejects
  Scenario: verdant/catalog-pin/1 (VE-86) forbids unknown or carrier fields, stale/private kernels, and duplicate entries
    Given VerdantUI.StudioApi in app/src/VerdantUI/StudioApi.lex.tex
    When prism-code check proves catalog_pin_refuses_unknown_or_carrier_field, catalog_pin_requires_current_shared_kernel, and catalog_pin_refuses_duplicate_entry
    Then unknown or carrier fields are refused with "refused: catalog pin forbids unknown or carrier fields"
