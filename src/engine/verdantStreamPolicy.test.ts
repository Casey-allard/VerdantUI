import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createDefaultStreamPolicy,
  evaluateStreamMutation,
  resolveContentAcrossStreams,
  type IdentityCredentialAssertion,
  type SignedDenylistRecord,
  type StreamGovernancePolicy,
} from './verdantStreamPolicy';

const makeVc = (prismId: string, overrides?: Partial<IdentityCredentialAssertion>): IdentityCredentialAssertion => ({
  schema: 'w3c/vc/2.0',
  subjectPrismId: prismId,
  issuerDid: 'did:web:issuer.example',
  assuranceLevel: 'IAL2',
  legalNameBound: true,
  selectiveDisclosure: true,
  rawDocumentStored: false,
  status: 'active',
  signatureHex: 'aa'.repeat(32),
  ...overrides,
});

describe('verdantStreamPolicy — open-contribution quorum, revocation refcount, IPIP-383 denylist, and W3C VC 2.0 policy', () => {
  it('enforces co-signed quorum (refuses unsigned and single-party) and critical-infrastructure W3C VC 2.0 IAL2+ credentials', () => {
    const verdantPolicy = createDefaultStreamPolicy({
      streamId: 'stream:verdant-main',
      projectName: 'Verdant',
      authorizedMembers: ['prism:afflom-27bcb0c3', 'prism:agent-28d9a2eb', 'prism:claude-c401e749'],
      quorumThreshold: 2,
      denylistIds: ['dl:core-1'],
    });
    assert.equal(verdantPolicy.projectClass, 'critical-infrastructure');
    assert.equal(verdantPolicy.requireLegalNameCredential, true);
    assert.equal(verdantPolicy.minAssuranceLevel, 'IAL2');

    // 1. Unsigned -> refused ERR_UNSIGNED
    const unsigned = evaluateStreamMutation(verdantPolicy, {
      streamId: verdantPolicy.streamId,
      targetCid: 'bafkreiabc',
      action: 'pin',
      announcerPrismId: 'prism:afflom-27bcb0c3',
      signatures: [],
    });
    assert.equal(unsigned.allowed, false);
    assert.equal(unsigned.code, 'ERR_UNSIGNED');

    // 2. Single-party (announcer alone, even duplicated) -> refused ERR_SINGLE_PARTY
    const singleParty = evaluateStreamMutation(verdantPolicy, {
      streamId: verdantPolicy.streamId,
      targetCid: 'bafkreiabc',
      action: 'pin',
      announcerPrismId: 'prism:afflom-27bcb0c3',
      signatures: [
        { signerPrismId: 'prism:afflom-27bcb0c3', role: 'announcer', signatureValid: true, credential: makeVc('prism:afflom-27bcb0c3') },
        { signerPrismId: 'prism:afflom-27bcb0c3', role: 'co-signer', signatureValid: true, credential: makeVc('prism:afflom-27bcb0c3') },
      ],
    });
    assert.equal(singleParty.allowed, false);
    assert.equal(singleParty.code, 'ERR_SINGLE_PARTY');

    // 3. Missing W3C VC 2.0 credential on critical-infrastructure project -> refused ERR_MISSING_CREDENTIAL
    const missingCred = evaluateStreamMutation(verdantPolicy, {
      streamId: verdantPolicy.streamId,
      targetCid: 'bafkreiabc',
      action: 'pin',
      announcerPrismId: 'prism:afflom-27bcb0c3',
      signatures: [
        { signerPrismId: 'prism:afflom-27bcb0c3', role: 'announcer', signatureValid: true, credential: makeVc('prism:afflom-27bcb0c3') },
        { signerPrismId: 'prism:agent-28d9a2eb', role: 'co-signer', signatureValid: true },
      ],
    });
    assert.equal(missingCred.allowed, false);
    assert.equal(missingCred.code, 'ERR_MISSING_CREDENTIAL');

    // 4. Raw ID document stored -> refused ERR_RAW_ID_STORED
    const rawDoc = evaluateStreamMutation(verdantPolicy, {
      streamId: verdantPolicy.streamId,
      targetCid: 'bafkreiabc',
      action: 'pin',
      announcerPrismId: 'prism:afflom-27bcb0c3',
      signatures: [
        { signerPrismId: 'prism:afflom-27bcb0c3', role: 'announcer', signatureValid: true, credential: makeVc('prism:afflom-27bcb0c3', { rawDocumentStored: true }) },
        { signerPrismId: 'prism:agent-28d9a2eb', role: 'co-signer', signatureValid: true, credential: makeVc('prism:agent-28d9a2eb') },
      ],
    });
    assert.equal(rawDoc.allowed, false);
    assert.equal(rawDoc.code, 'ERR_RAW_ID_STORED');

    // 5. Valid co-signed mutation with IAL2+ selective-disclosure credentials -> ALLOWED
    const ok = evaluateStreamMutation(verdantPolicy, {
      streamId: verdantPolicy.streamId,
      targetCid: 'bafkreiabc',
      action: 'pin',
      announcerPrismId: 'prism:afflom-27bcb0c3',
      signatures: [
        { signerPrismId: 'prism:afflom-27bcb0c3', role: 'announcer', signatureValid: true, credential: makeVc('prism:afflom-27bcb0c3') },
        { signerPrismId: 'prism:agent-28d9a2eb', role: 'co-signer', signatureValid: true, credential: makeVc('prism:agent-28d9a2eb') },
      ],
    });
    assert.equal(ok.allowed, true);
    assert.equal(ok.code, 'OK');
    assert.deepEqual(ok.validSigners, ['prism:afflom-27bcb0c3', 'prism:agent-28d9a2eb']);
  });

  it('handles revocation refcounting, cross-stream pinning, and pre-emptive IPIP-383 signed denylists', () => {
    const streamA = createDefaultStreamPolicy({
      streamId: 'stream:a',
      projectName: 'community-notes',
      authorizedMembers: ['prism:a', 'prism:b'],
      denylistIds: ['dl:core-1'],
    });
    const streamB = createDefaultStreamPolicy({
      streamId: 'stream:b',
      projectName: 'archive-mirror',
      authorizedMembers: ['prism:a', 'prism:b'],
      denylistIds: ['dl:core-1'],
    });
    const policies = new Map<string, StreamGovernancePolicy>([
      [streamA.streamId, streamA],
      [streamB.streamId, streamB],
    ]);

    // Stream A revokes CID, but Stream B still cross-pins it -> refcount=1, still resolvable!
    const crossPinned = resolveContentAcrossStreams({
      cid: 'bafkrei-keep',
      pins: [
        { streamId: 'stream:a', cid: 'bafkrei-keep', status: 'revoked' },
        { streamId: 'stream:b', cid: 'bafkrei-keep', status: 'pinned' },
      ],
      policies,
      denylists: [],
    });
    assert.equal(crossPinned.refcount, 1);
    assert.equal(crossPinned.agesOut, false);
    assert.equal(crossPinned.resolvable, true);

    // Once Stream B also revokes -> refcount=0, agesOut=true!
    const agedOut = resolveContentAcrossStreams({
      cid: 'bafkrei-keep',
      pins: [
        { streamId: 'stream:a', cid: 'bafkrei-keep', status: 'revoked' },
        { streamId: 'stream:b', cid: 'bafkrei-keep', status: 'revoked' },
      ],
      policies,
      denylists: [],
    });
    assert.equal(agedOut.refcount, 0);
    assert.equal(agedOut.agesOut, true);
    assert.equal(agedOut.resolvable, false);

    // Signed IPIP-383 denylist pre-emptively blocks both pinning AND resolution across streams!
    const denylist: SignedDenylistRecord = {
      schema: 'verdant/denylist/ipip-383/1',
      denylistId: 'dl:core-1',
      issuerPrismId: 'prism:afflom-27bcb0c3',
      signatureValid: true,
      blockedCids: ['bafkrei-blocked'],
    };
    const deniedPin = evaluateStreamMutation(
      streamA,
      {
        streamId: 'stream:a',
        targetCid: 'bafkrei-blocked',
        action: 'pin',
        announcerPrismId: 'prism:a',
        signatures: [
          { signerPrismId: 'prism:a', role: 'announcer', signatureValid: true },
          { signerPrismId: 'prism:b', role: 'co-signer', signatureValid: true },
        ],
      },
      [denylist],
    );
    assert.equal(deniedPin.allowed, false);
    assert.equal(deniedPin.code, 'ERR_DENYLISTED');

    const deniedResolve = resolveContentAcrossStreams({
      cid: 'bafkrei-blocked',
      pins: [{ streamId: 'stream:b', cid: 'bafkrei-blocked', status: 'pinned' }],
      policies,
      denylists: [denylist],
    });
    assert.equal(deniedResolve.resolvable, false);
    assert.deepEqual(deniedResolve.blockedByStreams, ['stream:b']);
  });
});
