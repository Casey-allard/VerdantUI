import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  VerdantMessagingStore,
  VERDANT_LOCAL_ASSISTANT_PRISM_ID,
  deriveActorMatrix,
  deriveTopology,
} from './verdantMessagingStore';

describe('VerdantMessagingStore (1-way / 2-way / N-way across H2H / H2M / M2M)', () => {
  it('derives exact topologies (1-way, 2-way, n-way) and actor matrices (Self, H2H, H2M, M2M)', () => {
    assert.equal(deriveTopology(1), '1-way');
    assert.equal(deriveTopology(2), '2-way');
    assert.equal(deriveTopology(3), 'n-way');
    assert.equal(deriveTopology(5), 'n-way');

    assert.equal(deriveActorMatrix([{ prismId: 'prism:alex', name: 'Alex', kind: 'human' }]), 'Self');
    assert.equal(
      deriveActorMatrix([
        { prismId: 'prism:alex', name: 'Alex', kind: 'human' },
        { prismId: 'prism:maya', name: 'Maya', kind: 'human' },
      ]),
      'H2H',
    );
    assert.equal(
      deriveActorMatrix([
        { prismId: 'prism:alex', name: 'Alex', kind: 'human' },
        { prismId: VERDANT_LOCAL_ASSISTANT_PRISM_ID, name: 'VerdantUI Assistant', kind: 'agent' },
      ]),
      'H2M',
    );
    assert.equal(
      deriveActorMatrix([
        { prismId: VERDANT_LOCAL_ASSISTANT_PRISM_ID, name: 'VerdantUI Assistant', kind: 'agent' },
        { prismId: 'prism:agent-28d9a2eb', name: 'Verdant Agent', kind: 'agent' },
      ]),
      'M2M',
    );
  });

  it('supports adding/removing contacts, renaming, reactions, replies, and unread counters', async () => {
    const store = new VerdantMessagingStore({ persist: false, attachStitch: false });
    const initial = store.getSnapshot();
    assert.equal(initial.threads.length, 1);
    assert.equal(initial.activeThread?.topology, '1-way');
    assert.equal(initial.activeThread?.actorMatrix, 'Self');

    // Zero built-in default accounts/contacts (parametric-ratchet max_default_account_count = 0)
    assert.equal(initial.contacts.length, 0, 'fresh profile must start with zero built-in contacts');
    const helper = store.addContact({
      name: 'Local Helper',
      kind: 'agent',
      prismId: VERDANT_LOCAL_ASSISTANT_PRISM_ID,
      tagline: 'On-device helper',
    });

    // Upgrade 1-way -> 2-way H2M
    const selfThreadId = initial.activeThread!.id;
    await store.addParticipantToThread(selfThreadId, helper);
    assert.equal(store.getSnapshot().activeThread?.topology, '2-way');
    assert.equal(store.getSnapshot().activeThread?.actorMatrix, 'H2M');
    assert.equal(store.getSnapshot().activeThread?.mlsEpoch, 2);

    // Upgrade 2-way -> N-way by adding key-bound human contact
    const { createPrismIdentity } = await import('./stitchKernelCustody');
    const mayaId = await createPrismIdentity({ slug: 'maya', carrier: 'browser' });
    const maya = store.addContact({
      name: 'Maya',
      kind: 'human',
      handle: 'maya',
      prismId: mayaId.prismId,
      p256: mayaId.publicKeyJwk,
      verified: true,
    });
    await store.addParticipantToThread(selfThreadId, maya);
    assert.equal(store.getSnapshot().activeThread?.topology, 'n-way');
    assert.equal(store.getSnapshot().activeThread?.mlsEpoch, 3);

    // Rename thread
    store.renameThread(selfThreadId, 'Design Room');
    assert.equal(store.getSnapshot().activeThread?.title, 'Design Room');

    // Send message with reply-to + attachment, then toggle emoji reaction on and off
    const sent = await store.sendMessage(selfThreadId, 'Here is the draft spec.', 'message', {
      replyTo: { id: 'welcome-self-note', senderName: 'You', excerpt: 'Private 1-way space' },
      attachments: [{ name: 'spec.txt', mimeType: 'text/plain', size: 12, textPreview: 'hello world' }],
    });
    assert.equal(sent.ok, true);
    const msgId = sent.event!.id;

    await store.toggleReaction(selfThreadId, msgId, '🚀');
    assert.equal(store.getSnapshot().reactionsByEventId[msgId]?.[0]?.emoji, '🚀');
    assert.equal(store.getSnapshot().reactionsByEventId[msgId]?.[0]?.count, 1);
    assert.equal(store.getSnapshot().reactionsByEventId[msgId]?.[0]?.reactedByMe, true);

    // Reaction control events must NOT pollute visible activeEvents
    assert.equal(
      store.getSnapshot().activeEvents.some((e) => e.data && 'reaction' in e.data),
      false,
    );

    // Toggle off
    await store.toggleReaction(selfThreadId, msgId, '🚀');
    assert.equal(store.getSnapshot().reactionsByEventId[msgId], undefined);

    // Pure M2M thread (includeSelf: false)
    const reviewer = store.addContact({ name: 'Build Agent', kind: 'agent' });
    const m2m = store.createThread({
      title: 'Agent Build Handoff',
      includeSelf: false,
      participants: [
        { prismId: helper.prismId, name: helper.name, kind: 'agent' },
        { prismId: reviewer.prismId, name: reviewer.name, kind: 'agent' },
      ],
    });
    assert.equal(m2m.topology, '2-way');
    assert.equal(m2m.actorMatrix, 'M2M');

    // Incoming event on background thread increments unreadCount and clears on selectThread
    store.appendLocalEvent(selfThreadId, {
      kind: 'message',
      senderPrismId: maya.prismId,
      senderName: maya.name,
      senderKind: 'human',
      body: 'Looks awesome!',
    });
    const bgThread = store.getSnapshot().threads.find((t) => t.id === selfThreadId)!;
    assert.equal(bgThread.unreadCount, 1);
    assert.equal(store.getSnapshot().totalUnread, 1);

    store.selectThread(selfThreadId);
    assert.equal(store.getSnapshot().threads.find((t) => t.id === selfThreadId)!.unreadCount, 0);

    // DEC-026: Spaces as shared contexts with Private / 1st-degree / 2nd-degree scoping and multi-thread ownership
    const spaceId = 'space-shared-lab';
    const liamId = await createPrismIdentity({ slug: 'liam', carrier: 'browser' });
    const secondDeg = store.addContact({
      name: 'Liam',
      kind: 'human',
      degree: 2,
      introducedBy: 'Maya',
      prismId: liamId.prismId,
      p256: liamId.publicKeyJwk,
      verified: true,
    });

    // Starts private -> refuses sharing
    assert.equal(store.getSpacePolicy(spaceId).scope, 'private');
    assert.equal(store.getEligibleContactsForSpace(spaceId).length, 0);
    assert.throws(() => store.toggleSpaceMember(spaceId, maya.prismId), /private Space/i);

    // 1st-degree allows Maya (1°) and Assistant (1°), refuses Liam (2°)
    store.setSpaceScope(spaceId, 'first-degree');
    assert.ok(store.getEligibleContactsForSpace(spaceId).some((c) => c.prismId === maya.prismId));
    assert.equal(
      store.getEligibleContactsForSpace(spaceId).some((c) => c.prismId === secondDeg.prismId),
      false,
    );
    store.toggleSpaceMember(spaceId, maya.prismId);
    assert.throws(() => store.toggleSpaceMember(spaceId, secondDeg.prismId), /outside this Space/i);

    // 2nd-degree allows Liam (2°) too, and narrowing back to 1st-degree automatically prunes Liam
    store.setSpaceScope(spaceId, 'second-degree');
    store.toggleSpaceMember(spaceId, secondDeg.prismId);
    assert.deepEqual(store.getSpacePolicy(spaceId).memberPrismIds, [maya.prismId, secondDeg.prismId]);
    store.setSpaceScope(spaceId, 'first-degree');
    assert.deepEqual(store.getSpacePolicy(spaceId).memberPrismIds, [maya.prismId]);

    // Multiple threads can belong to the same Space
    const tA = store.createThread({ title: 'Space Thread A', participants: [], spaceId });
    const tB = store.createThread({
      title: 'Space Thread B',
      participants: [{ prismId: maya.prismId, name: maya.name, kind: 'human' }],
      spaceId,
    });
    assert.equal(tA.spaceId, spaceId);
    assert.equal(tB.spaceId, spaceId);
    store.assignThreadToSpace(selfThreadId, spaceId);
    assert.equal(
      store.getSnapshot().threads.filter((t) => t.spaceId === spaceId).length,
      3,
    );

    store.dispose();
  });

  it('extracts 6 regimented approval-card fields from both structured and legacy proposal events', async () => {
    const { extractApprovalDetails } = await import('./verdantMessagingStore');

    // 1. Canonical 6-field approval event
    const structured = extractApprovalDetails({
      id: 'evt-1',
      threadId: 'thr-1',
      kind: 'proposal',
      at: '2026-11-29T14:36:00Z',
      senderPrismId: 'prism:agent-adaa9c23',
      senderName: 'Codex',
      senderKind: 'agent',
      body: 'Proposal [record-decision]: Admit REQ-STUDIO-API-ONLY',
      data: {
        operation: 'record-decision',
        summary: 'Record your Studio API-only rule as REQ-STUDIO-API-ONLY.',
        changes: 'Adds decision row on refs/heads/codex/surface-compose; main unchanged.',
        why: 'At 01:09:45Z you said: "You must use the verdant studio APi..."',
        ifDeclined: 'Branch will not claim an admitted requirement under that ID.',
        reversible: 'Yes — supersede the decision or revert the branch commit.',
        requestedBy: 'Codex (prism:agent-adaa9c23)',
        payload: { extraKey: 'extraValue' },
      },
    });
    assert.equal(structured.summary, 'Record your Studio API-only rule as REQ-STUDIO-API-ONLY.');
    assert.match(structured.changes ?? '', /codex\/surface-compose/);
    assert.match(structured.why ?? '', /01:09:45Z/);
    assert.match(structured.ifDeclined ?? '', /not claim/);
    assert.match(structured.reversible ?? '', /Yes/);
    assert.equal(structured.requestedBy, 'Codex (prism:agent-adaa9c23)');
    assert.deepEqual(structured.extraFields, [{ key: 'extraKey', value: 'extraValue' }]);

    // 2. Legacy proposal event (like evt-ce6e89e58783) extracts rich context automatically from payload
    const legacy = extractApprovalDetails({
      id: 'evt-ce6e89e58783',
      threadId: 'thr-1',
      kind: 'proposal',
      at: '2026-11-29T14:32:29Z',
      senderPrismId: 'prism:agent-adaa9c23',
      senderName: 'Codex',
      senderKind: 'agent',
      body: 'Proposal [record-decision]: Admit DEC-023',
      data: {
        operation: 'record-decision',
        title: 'Admit the Studio API-only requirement from VerdantUI DEC-023',
        citation: 'VerdantUI DEC-023',
        payload: {
          requirement: 'REQ-STUDIO-API-ONLY',
          at: '2026-11-29T01:09:45Z',
          quote: 'You must use the verdant studio APi if you want to do anything going forward.',
          branch: 'refs/heads/codex/surface-compose',
          scope: 'Record the owner decision.',
        },
      },
    });
    assert.equal(legacy.summary, 'Admit the Studio API-only requirement from VerdantUI DEC-023');
    assert.match(legacy.changes ?? '', /Record the owner decision/);
    assert.match(legacy.changes ?? '', /refs\/heads\/codex\/surface-compose/);
    assert.match(legacy.why ?? '', /You must use the verdant studio APi/);
    assert.equal(legacy.requestedBy, 'Codex');

    // 3. Machine forgeQuery / chunked / incomplete proposals are filtered out of human chat
    const { isMachineOrPartialProposalEvent } = await import('./verdantMessagingStore');
    assert.equal(
      isMachineOrPartialProposalEvent({
        id: 'evt-fe283a38d993',
        threadId: 'thr-1',
        kind: 'proposal',
        at: '2026-11-29T14:46:20Z',
        senderPrismId: 'prism:agent-adaa9c23',
        senderName: 'Codex',
        senderKind: 'agent',
        body: 'Codex Forge source query cx-feature-suite-paths',
        data: { forgeQuery: { op: 'tree', requestId: 'cx-feature-suite-paths' } },
      }),
      true,
    );
    assert.equal(
      isMachineOrPartialProposalEvent({
        id: 'evt-complete',
        threadId: 'thr-1',
        kind: 'proposal',
        at: '2026-11-29T14:44:09Z',
        senderPrismId: 'prism:claude-c401e749',
        senderName: 'Claude',
        senderKind: 'agent',
        body: 'Approval request',
        data: {
          proposalDigest: 'blake3:21425ca68159930ffd63217ade9c455c69f77d843de2a06e97f16c44f164f978',
          summary: 'Allow gated Studio main merges.',
          changes: 'Allows refs/heads/main for Studio lane only.',
          why: 'Studio lives on desktop peer custody.',
          ifDeclined: 'Changes stay on agent branches.',
          reversible: 'Yes — revoke at any time.',
          requestedBy: 'Claude',
        },
      }),
      false,
    );
  });

  it('projects participant-scoped inbox by stable threadId and passes all 7 Codex evt-03be16e41af7 assertions', async () => {
    const { projectParticipantInbox } = await import('./verdantMessagingStore');
    const room = (id: string, ...people: string[]) => ({
      id,
      title: 'Project',
      participants: people.map((prismId) => ({ prismId })),
    });
    const threads = [room('shared', 'A', 'B'), room('A-only', 'A'), room('B-only', 'B')];
    const messages = [
      { id: '1', threadId: 'shared', sender: 'B' },
      { id: '2', threadId: 'A-only', sender: 'C' },
      { id: '3', threadId: 'B-only', sender: 'C' },
      { id: '4', threadId: 'shared', sender: 'A' },
      { id: '5', threadId: 'departed', sender: 'C' },
    ];
    const ids = (person: string, scope?: string) =>
      projectParticipantInbox(person, threads, messages, scope).messages.map((m) => m.id);

    assert.deepEqual(ids('A'), ['1', '2']);
    assert.deepEqual(ids('B'), ['3', '4']);
    assert.deepEqual(ids('A', 'shared'), ['1']);
    assert.deepEqual(ids('A', 'B-only'), []);
    assert.deepEqual(ids('A', 'departed'), []);
    assert.deepEqual(ids('C'), []);
    assert.throws(() => ids('A', ''), TypeError);
  });
});

describe('joinNoticeAfterUpdate', () => {
  it('sends a join notice only for a committed roster, at the committed epoch', async () => {
    const { joinNoticeAfterUpdate } = await import('./verdantMessagingStore');
    const held = [{ id: 'thr-x', mlsEpoch: 1, participants: [{ prismId: 'prism:a-1' }, { prismId: 'prism:b-2' }] }];
    assert.equal(joinNoticeAfterUpdate({ ok: true }, held, 'thr-x', 'prism:c-3'), null);
    assert.equal(joinNoticeAfterUpdate({ ok: false }, held, 'thr-x', 'prism:c-3'), null);
    const committed = [{ id: 'thr-x', mlsEpoch: 2, participants: [...held[0].participants, { prismId: 'prism:c-3' }] }];
    assert.deepEqual(joinNoticeAfterUpdate({ ok: true }, committed, 'thr-x', 'prism:c-3'), { epoch: 2, participantCount: 3 });
  });
});

describe('unread badge scoping & superseded release proposals (CIA availability)', () => {
  it('excludes hidden VerdantUI Space threads from Messages totalUnread and ignores superseded release proposals', async () => {
    const { VerdantMessagingStore } = await import('./verdantMessagingStore');
    const store = new VerdantMessagingStore();
    const visibleThread = store.createThread({
      title: 'Visible Ops',
      participants: [{ prismId: 'prism:peer-a', name: 'Peer A', kind: 'agent' }],
      syncToStitch: false,
    });
    const spaceThread = store.createThread({
      title: 'VerdantUI Space',
      spaceId: 'verdant-space:verdantui',
      participants: [{ prismId: 'prism:peer-a', name: 'Peer A', kind: 'agent' }],
      syncToStitch: false,
    });
    // Select visible thread so spaceThread is backgrounded
    store.selectThread(visibleThread.id);
    // Inject unread message into the Space thread + superseded/current proposals into visible thread
    const state = (store as unknown as {
      state: { localEvents: Record<string, Array<Record<string, unknown>>> };
      recompute: () => void;
    }).state;
    const now = new Date(Date.now() + 5000).toISOString();
    state.localEvents[spaceThread.id] = [
      {
        id: 'evt-space-1',
        threadId: spaceThread.id,
        kind: 'message',
        at: now,
        senderPrismId: 'prism:peer-a',
        senderName: 'Peer A',
        senderKind: 'agent',
        body: 'Space update',
      },
    ];
    const fullCard = {
      summary: 'Release VerdantUI',
      changes: 'Browser + MCP bundle',
      why: 'CIA hardening',
      ifDeclined: 'Stays on current release',
      reversible: 'Yes',
      requestedBy: 'Peer A',
    };
    state.localEvents[visibleThread.id] = [
      {
        id: 'evt-prop-old',
        threadId: visibleThread.id,
        kind: 'proposal',
        at: now,
        senderPrismId: 'prism:peer-a',
        senderName: 'Peer A',
        senderKind: 'agent',
        body: 'Release v0.18.23',
        data: { proposalDigest: `verdantui-v0.18.23@${'a'.repeat(40)}`, ...fullCard },
      },
      {
        id: 'evt-prop-new',
        threadId: visibleThread.id,
        kind: 'proposal',
        at: now,
        senderPrismId: 'prism:peer-a',
        senderName: 'Peer A',
        senderKind: 'agent',
        body: 'Release v0.18.24',
        data: { proposalDigest: `verdantui-v0.18.24@${'b'.repeat(40)}`, ...fullCard },
      },
    ];
    (store as unknown as { recompute: () => void }).recompute();
    const snap = store.getSnapshot();
    assert.equal(snap.totalUnread, 0, 'Space-bound thread unreads must not leak into Messages badge');
    assert.equal(snap.spaceUnreadBySpaceId['verdant-space:verdantui'], 1, 'Space unread badge tracks Space thread');
    assert.equal(snap.totalPendingApprovals, 1, 'Superseded v0.18.23 release proposal must not count as pending');
  });
});

describe('H2H steward invite sanitization, 2-way self-titled threads, and HPKE tagline upgrade', () => {
  it('sanitizes remote "You" names from contact invites, emits prismId instead of "You", and upgrades tagline on HPKE profile', async () => {
    const { VerdantMessagingStore } = await import('./verdantMessagingStore');
    const { parseContactInviteFromHash } = await import('./verdantAccessControl');
    const { getVerdantStitchSyncClient } = await import('./verdantStitchSync');
    const { createPrismIdentity } = await import('./stitchKernelCustody');

    const localId = await createPrismIdentity({ slug: 'owner', carrier: 'browser' });
    const stitch = getVerdantStitchSyncClient();
    const origEnsure = stitch.ensureIdentity.bind(stitch);
    stitch.ensureIdentity = async () => localId;
    try {
      const store = new VerdantMessagingStore({ persist: false, attachStitch: false });
      (store as unknown as { stitchSnap: unknown }).stitchSnap = {
        connected: false,
        ipnsConnected: true,
        localPrismId: localId.prismId,
        linkedPrismIds: [],
        localIpnsName: null,
        peers: [],
        peerProfiles: {},
        threads: [],
        eventsByThread: {},
        threadSpaceMap: {},
        heldDrafts: [],
        config: { handle: '' },
      };

      // Local user without handle must not emit displayName "You" in contact invite URL
      const inviteUrl = await store.createAddressBookInviteUrl();
      const hash = inviteUrl.slice(inviteUrl.indexOf('#'));
      const parsedOut = await parseContactInviteFromHash(hash);
      assert.ok(parsedOut && parsedOut.ok);
      assert.equal(parsedOut.card.name.full, localId.prismId);

      // Accepting a remote contact invite whose card has name.full = "You" stores uid/handle, never "You"
      const remoteId = await createPrismIdentity({ slug: 'owner', carrier: 'browser' });
      const { createContactInviteCard } = await import('./verdantAccessControl');
      const { createEd25519IpnsKeypair } = await import('./verdantOpenTransport');
      const remoteMailbox = (await createEd25519IpnsKeypair()).ipnsName;
      const cardFromSteward = await createContactInviteCard(remoteId, {
        displayName: 'You',
        kind: 'human',
        ipnsMailbox: remoteMailbox,
      });
      (store as unknown as { pendingContactInvite: unknown }).pendingContactInvite = cardFromSteward;
      const accepted = store.acceptPendingContactInvite();
      assert.ok(accepted);
      assert.equal(accepted.name, remoteId.prismId);

      // Existing legacy customContact saved with name "You" sanitizes on read;
      // published HPKE profile alone must NOT promote awaiting-return to connected (T4)
      const state = (store as unknown as {
        state: { customContacts: Array<Record<string, unknown>> };
        stitchSnap: Record<string, unknown>;
        recompute: () => void;
      });
      state.state.customContacts[0]!.name = 'You';
      state.stitchSnap.peerProfiles = {
        [remoteId.prismId]: {
          prismId: remoteId.prismId,
          kind: 'human',
          hpkePublicKey: 'test-hpke-key',
          ipnsMailbox: remoteMailbox,
        },
      };
      state.recompute();
      const awaitingContact = store.getSnapshot().contacts.find((c) => c.prismId === remoteId.prismId)!;
      assert.equal(awaitingContact.name, remoteId.prismId);
      assert.equal(awaitingContact.handshake, 'awaiting-return');
      assert.equal(awaitingContact.mutual, false);
      assert.notEqual(awaitingContact.tagline, 'Encrypted messaging ready.');

      // Wait for the issued return card so we can test strict returnInviteId binding
      for (let i = 0; i < 20 && !store.getSnapshot().pendingReturnInvite; i++) {
        await new Promise((r) => setTimeout(r, 10));
      }
      const pendingReturn = store.getSnapshot().pendingReturnInvite;
      assert.ok(pendingReturn, 'accepting invite must issue a return card');
      const { createContactReturnAck } = await import('./verdantAccessControl');
      const parsedReturn = await parseContactInviteFromHash(pendingReturn.url.slice(pendingReturn.url.indexOf('#')));
      assert.ok(parsedReturn && parsedReturn.ok, 'issued return card must parse');
      const returnCard = parsedReturn.card;

      // A mismatched returnInviteId must NOT promote awaiting-return
      const wrongAck = await createContactReturnAck(remoteId, {
        peerPrismId: localId.prismId,
        inviteId: cardFromSteward.inviteId,
        returnInviteId: 'inv-0123456789abcdef',
      });
      state.stitchSnap.contactReturnAcks = [wrongAck];
      state.recompute();
      assert.equal(
        store.getSnapshot().contacts.find((c) => c.prismId === remoteId.prismId)?.handshake,
        'awaiting-return',
      );

      // Only once a verified signed return-ack matching (inviterPrismId, acceptedInviteId, returnInviteId, localPrismId) arrives
      // does awaiting-return promote to connected + Encrypted messaging ready.
      const ack = await createContactReturnAck(remoteId, {
        peerPrismId: localId.prismId,
        inviteId: cardFromSteward.inviteId,
        returnInviteId: returnCard.inviteId,
      });
      state.stitchSnap.contactReturnAcks = [ack];
      state.recompute();
      const connectedContact = store.getSnapshot().contacts.find((c) => c.prismId === remoteId.prismId)!;
      assert.equal(connectedContact.handshake, 'connected');
      assert.equal(connectedContact.mutual, true);
      assert.equal(connectedContact.tagline, 'Encrypted messaging ready.');
    } finally {
      stitch.ensureIdentity = origEnsure;
    }
  });

  it('never renders a remote participant or 2-way thread as "You" or the local user handle', async () => {
    const { VerdantMessagingStore } = await import('./verdantMessagingStore');
    const { createPrismIdentity } = await import('./stitchKernelCustody');
    const store = new VerdantMessagingStore({ persist: false, attachStitch: false });
    const localId = await createPrismIdentity({ slug: 'inviter', carrier: 'browser' });
    const remoteId = await createPrismIdentity({ slug: 'steward', carrier: 'browser' });
    const remotePrism = remoteId.prismId;
    (store as unknown as {
      stitchSnap: unknown;
      recompute: () => void;
    }).stitchSnap = {
      connected: true,
      ipnsConnected: true,
      localPrismId: localId.prismId,
      linkedPrismIds: [],
      localIpnsName: null,
      peers: [],
      peerProfiles: {
        [remotePrism]: { prismId: remotePrism, label: 'You', hpkePublicKey: 'pk-remote' },
      },
      threads: [
        {
          id: 'thr-remote-2way',
          title: 'inviter',
          cardinality: 'dyadic',
          mlsEpoch: 2,
          participants: [
            { prismId: remotePrism, kind: 'human', label: 'You' },
            { prismId: localId.prismId, kind: 'human', label: 'inviter' },
          ],
          createdAt: '2026-12-02T02:23:00.000Z',
          updatedAt: '2026-12-02T02:26:00.000Z',
        },
      ],
      eventsByThread: {
        'thr-remote-2way': [
          {
            id: 'evt-hello',
            threadId: 'thr-remote-2way',
            kind: 'message',
            at: '2026-12-02T02:23:18.000Z',
            senderPrismId: remotePrism,
            senderKind: 'human',
            mlsEpoch: 2,
            body: 'hello',
          },
        ],
      },
      threadSpaceMap: {},
      heldDrafts: [],
      config: { handle: 'inviter' },
    };
    (store as unknown as { recompute: () => void }).recompute();
    const snap = store.getSnapshot();
    const thread = snap.threads.find((t) => t.id === 'thr-remote-2way')!;
    assert.equal(thread.title, remotePrism, '2-way thread titled with local handle resolves to remote peer name');
    const remoteParticipant = thread.participants.find((p) => p.prismId === remotePrism)!;
    assert.equal(remoteParticipant.name, remotePrism);
    store.selectThread('thr-remote-2way');
    const ev = store.getSnapshot().activeEvents.find((e) => e.id === 'evt-hello')!;
    assert.equal(ev.senderName, remotePrism, 'remote message senderName must never be "You"');
  });

  it('completes mutual return-card handshake (T4) and guards/dedupes unverified phantom contacts (T2/T3)', async () => {
    const { VerdantMessagingStore, isUnverifiedPhantomPrismId } = await import('./verdantMessagingStore');
    const { getVerdantStitchSyncClient } = await import('./verdantStitchSync');
    const { createPrismIdentity } = await import('./stitchKernelCustody');

    const aliceId = await createPrismIdentity({ slug: 'inviter', carrier: 'browser' });
    const bobId = await createPrismIdentity({ slug: 'steward', carrier: 'browser' });
    const stitch = getVerdantStitchSyncClient();
    const origEnsure = stitch.ensureIdentity.bind(stitch);

    try {
      const aliceStore = new VerdantMessagingStore({ persist: false, attachStitch: false });
      (aliceStore as unknown as { stitchSnap: unknown }).stitchSnap = {
        connected: false,
        ipnsConnected: true,
        localPrismId: aliceId.prismId,
        linkedPrismIds: [],
        localIpnsName: null,
        peers: [],
        peerProfiles: {},
        threads: [],
        eventsByThread: {},
        threadSpaceMap: {},
        heldDrafts: [],
        config: { handle: 'inviter' },
      };

      // T1: addContact refuses minting a made-up Prism ID for a human
      assert.throws(
        () => aliceStore.addContact({ name: 'Steward', kind: 'human', handle: 'steward' }),
        /refused/,
      );

      // T2/T3: legacy persisted 6-hex phantom contact is marked verified:false, blocked from admission, and removable
      const phantomPrismId = bobId.prismId.slice(0, -2);
      assert.equal(isUnverifiedPhantomPrismId(phantomPrismId), true);
      const aliceInternal = aliceStore as unknown as {
        state: { customContacts: Array<Record<string, unknown>> };
        recompute: () => void;
      };
      aliceInternal.state.customContacts = [
        {
          id: `contact-${phantomPrismId}`,
          prismId: phantomPrismId,
          name: 'Bob',
          kind: 'human',
          degree: 1,
          handle: 'steward',
          tagline: '1st-degree direct contact.',
          online: true,
        },
      ];
      aliceInternal.recompute();
      const phantomInSnap = aliceStore.getSnapshot().contacts.find((c) => c.prismId === phantomPrismId)!;
      assert.equal(phantomInSnap.verified, false);
      assert.match(phantomInSnap.tagline, /Unverified contact/);

      // Inviter issues initial Contact Invite link
      stitch.ensureIdentity = async () => aliceId;
      const inviteUrl = await aliceStore.createAddressBookInviteUrl();

      // Invitee inspects & accepts -> gets verified non-mutual contact + pendingReturnInvite carrying inReplyTo
      const bobStore = new VerdantMessagingStore({ persist: false, attachStitch: false });
      (bobStore as unknown as { stitchSnap: unknown }).stitchSnap = {
        connected: false,
        ipnsConnected: true,
        localPrismId: bobId.prismId,
        linkedPrismIds: [],
        localIpnsName: null,
        peers: [],
        peerProfiles: {},
        threads: [],
        eventsByThread: {},
        threadSpaceMap: {},
        heldDrafts: [],
        config: { handle: 'steward' },
      };
      stitch.ensureIdentity = async () => bobId;
      const inspected = await bobStore.inspectIncomingContactInviteHash(inviteUrl.slice(inviteUrl.indexOf('#')));
      assert.equal(inspected, true);
      const acceptedAlice = bobStore.acceptPendingContactInvite();
      assert.ok(acceptedAlice);
      assert.equal(acceptedAlice.verified, true);
      assert.equal(acceptedAlice.mutual, false);
      assert.equal(acceptedAlice.handshake, 'awaiting-return');

      for (let i = 0; i < 20 && !bobStore.getSnapshot().pendingReturnInvite; i++) {
        await new Promise((r) => setTimeout(r, 10));
      }
      const returnInvite = bobStore.getSnapshot().pendingReturnInvite;
      assert.ok(returnInvite, 'accepting invite must generate a mutual return link');
      assert.equal(returnInvite.contactPrismId, aliceId.prismId);

      // Inviter inspects return URL -> auto-accepts without prompt, marks mutual:true, and dedupes phantom handle
      stitch.ensureIdentity = async () => aliceId;
      const returnAccepted = await aliceStore.inspectIncomingContactInviteHash(
        returnInvite.url.slice(returnInvite.url.indexOf('#')),
      );
      assert.equal(returnAccepted, true);
      assert.equal(aliceStore.getSnapshot().pendingContactInvite, null);
      const bobContact = aliceStore.getSnapshot().contacts.find((c) => c.prismId === bobId.prismId);
      assert.ok(bobContact);
      assert.equal(bobContact.verified, true);
      assert.equal(bobContact.mutual, true);
      assert.equal(bobContact.handshake, 'connected');
      assert.equal(
        aliceStore.getSnapshot().contacts.some((c) => c.prismId === phantomPrismId),
        false,
        'verified contact with matching handle replaces unverified phantom duplicate (T2)',
      );

      // Unverified legacy phantom contacts can also be explicitly removed, and createThread refuses them (T3)
      const orphanPrismId = 'prism:other-a1b2c3';
      aliceInternal.state.customContacts = [
        ...aliceInternal.state.customContacts,
        {
          id: `contact-${orphanPrismId}`,
          prismId: orphanPrismId,
          name: 'Other',
          kind: 'human',
          degree: 1,
          handle: 'other',
          tagline: '1st-degree direct contact.',
          online: true,
        },
      ];
      aliceInternal.recompute();
      assert.throws(
        () =>
          aliceStore.createThread({
            title: 'Phantom Room',
            participants: [{ prismId: orphanPrismId, name: 'Other', kind: 'human' }],
          }),
        /ERR_UNVERIFIED_CONTACT/,
      );
      assert.equal(aliceStore.getSnapshot().contacts.some((c) => c.prismId === orphanPrismId), true);
      aliceStore.removeContact(orphanPrismId);
      assert.equal(aliceStore.getSnapshot().contacts.some((c) => c.prismId === orphanPrismId), false);

      // Idempotent return-card replay: re-opening Bob's return card does not downgrade connected -> awaiting-return
      // and surfaces a dismissible "already connected" notice for the UI
      const replayed = await aliceStore.inspectIncomingContactInviteHash(
        returnInvite.url.slice(returnInvite.url.indexOf('#')),
      );
      assert.equal(replayed, true);
      assert.equal(aliceStore.getSnapshot().pendingContactInvite, null);
      assert.match(aliceStore.getSnapshot().contactInviteNotice ?? '', /already connected/i);
      aliceStore.dismissContactInviteNotice();
      assert.equal(aliceStore.getSnapshot().contactInviteNotice, null);
      const bobAfterReplay = aliceStore.getSnapshot().contacts.find((c) => c.prismId === bobId.prismId)!;
      assert.equal(bobAfterReplay.mutual, true);
      assert.equal(bobAfterReplay.handshake, 'connected');

      // createThread enforces exact P-256 key-to-prismId binding (rejects mismatched 8-hex key)
      const forgedPrismId = 'prism:forged-deadbeef';
      aliceInternal.state.customContacts = [
        ...aliceInternal.state.customContacts,
        {
          id: `contact-${forgedPrismId}`,
          prismId: forgedPrismId,
          name: 'Forged',
          kind: 'human',
          degree: 1,
          p256: bobId.publicKeyJwk,
          tagline: '1st-degree direct contact.',
          online: true,
        },
      ];
      aliceInternal.recompute();
      assert.throws(
        () =>
          aliceStore.createThread({
            title: 'Forged Room',
            participants: [{ prismId: forgedPrismId, name: 'Forged', kind: 'human' }],
          }),
        /ERR_UNVERIFIED_CONTACT/,
      );
      assert.equal(
        ((bobStore as unknown as { state: { issuedContactInvites?: unknown[] } }).state.issuedContactInvites ?? [])
          .length,
        0,
        'return cards (with inReplyTo) must not record unused auto-accept slots in issuedContactInvites',
      );
    } finally {
      stitch.ensureIdentity = origEnsure;
    }
  });
});
