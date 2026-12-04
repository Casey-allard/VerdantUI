import { createSignedEnvelopeV2, verifyEnvelopeV2 } from './verdantEnvelopeV2';
import { ENCRYPTED_CHAT_SCHEMA, type SealedChatEnvelopePayload } from './verdantEncryptedChat';
import type { SignedHelperAuthorization } from './verdantHelperOnboarding';
import type { PrismInstanceIdentity } from './stitchKernelCustody';
import type { StitchThread, StitchThreadEvent } from './verdantStitchSync';
import { verifyStitchThreadEvent, p256KeyThumbprint } from './verdantStitchSync';

export interface PairedPushRoute {
  readonly url: string;
  readonly threadId: string;
  readonly grant: SignedHelperAuthorization;
  readonly guestPrismIds?: readonly string[];
}

export function pushTopic(route: PairedPushRoute): string {
  const topic = route.grant.grantId + '.' + route.threadId;
  const guests = route.guestPrismIds ?? [];
  return guests.length ? topic + '.group.' + [...guests].sort().join(',') : topic;
}

export function pairedThread(thread: StitchThread | null | undefined, route: PairedPushRoute): boolean {
  if (!thread || thread.id !== route.threadId) return false;
  const guests = route.guestPrismIds ?? [];
  const expected = [route.grant.ownerPrismId, route.grant.helperPrismId, ...guests];
  const members = new Map(thread.participants.map(p => [p.prismId, p.kind]));
  return new Set(expected).size === expected.length && members.size === thread.participants.length &&
    members.size === expected.length && expected.every(id => members.has(id)) &&
    guests.every(id => members.get(id) === 'human');
}

export function hasGroupRecipients(route: PairedPushRoute, recipients?: Readonly<Record<string, unknown>>): boolean {
  const expected = [route.grant.ownerPrismId, route.grant.helperPrismId, ...(route.guestPrismIds ?? [])];
  return Boolean(recipients && Object.keys(recipients).length === expected.length &&
    expected.every(id => Object.hasOwn(recipients, id)));
}

/** The durable send owns its outbox claim through completion, including after a local receipt. */
export async function sendAlongsidePairedChat<T>(
  durable: (onSealed: (sealed: SealedChatEnvelopePayload) => void) => Promise<T>,
  paired: (sealed: SealedChatEnvelopePayload) => Promise<T>,
): Promise<T> {
  let resolveStored!: (result: T) => void;
  const stored = new Promise<T>((resolve) => { resolveStored = resolve; });
  let attempt: Promise<T> | undefined;
  const normal = durable((sealed) => {
    attempt = paired(sealed);
    void attempt.then(resolveStored, () => {});
  }).then((result) => {
    if (!attempt) return result;
    return attempt.catch(() => result);
  });
  return Promise.race([normal, stored]);
}

// A pairing link selects only a loopback port. It cannot redirect a chat to a remote origin.
export function localPushUrl(port: unknown): string {
  if (
    typeof port !== 'string' ||
    !/^\d{1,5}$/.test(port) ||
    Number(port) < 1024 ||
    Number(port) > 65535
  )
    throw new Error('Invalid local helper port');
  return 'http://127.0.0.1:' + Number(port);
}

export async function postPairedChat(
  route: PairedPushRoute,
  identity: PrismInstanceIdentity,
  sealedChat: SealedChatEnvelopePayload,
  eventId: string,
): Promise<void> {
  if (sealedChat.threadId !== route.threadId || sealedChat.senderPrismId !== identity.prismId)
    throw new Error('Sealed chat does not match the paired route');
  const receiver =
    identity.prismId === route.grant.ownerPrismId
      ? route.grant.helperPrismId
      : route.grant.ownerPrismId;
  if (!sealedChat.recipients?.[receiver] || !hasGroupRecipients(route, sealedChat.recipients))
    throw new Error('Missing sealed payload for the paired recipient');
  const envelope = await createSignedEnvelopeV2(identity, {
    destinationKeyId: pushTopic(route),
    deliveryClass: 'persistent',
    payloadKind: 'mls-ciphertext',
    payload: { eventId, relayPayload: { type: ENCRYPTED_CHAT_SCHEMA, sealedChat } },
  });
  const res = await fetch(route.url + '/mailbox/envelope', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(envelope),
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) throw new Error('Paired chat publish failed (' + res.status + ')');
  const { ack } = await res.json();
  const helper = route.grant.helperPrismId;
  const pin = p256KeyThumbprint(route.grant.helperPublicKeyJwk);
  if (!pin) throw new Error('Missing helper key');
  const checked = await verifyEnvelopeV2(ack, {
    allowedMembers: new Set([helper]),
    knownKeyThumbprints: new Map([[helper, pin]]),
    requireKnownKey: true,
  });
  if (
    !checked.ok ||
    checked.envelope.payloadKind !== 'ack' ||
    checked.envelope.inReplyTo !== envelope.id
  )
    throw new Error('Missing signed acknowledgement from the paired helper');
}

export async function openPairedEvent(
  raw: unknown,
  route: PairedPushRoute,
  peer: string,
  thread: StitchThread | null | undefined,
  open: (sealed: SealedChatEnvelopePayload) => Promise<unknown>,
): Promise<StitchThreadEvent> {
  if (!pairedThread(thread, route)) throw new Error('Paired thread membership changed');
  const g = route.grant;
  const key =
    peer === g.ownerPrismId
      ? g.ownerPublicKeyJwk
      : peer === g.helperPrismId
        ? g.helperPublicKeyJwk
        : null;
  const pin = p256KeyThumbprint(key);
  if (!pin) throw new Error('Unknown chat peer');
  const pins = new Map([[peer, pin]]);
  const checked = await verifyEnvelopeV2(raw, {
    allowedMembers: new Set([peer]),
    knownKeyThumbprints: pins,
    requireKnownKey: true,
  });
  if (!checked.ok) throw new Error(checked.reason);
  const env = checked.envelope;
  const wire = env.payload.relayPayload as
    | { type?: string; sealedChat?: SealedChatEnvelopePayload }
    | undefined;
  const sealed = wire?.sealedChat;
  if (
    env.destinationKeyId !== pushTopic(route) ||
    env.payloadKind !== 'mls-ciphertext' ||
    wire?.type !== ENCRYPTED_CHAT_SCHEMA ||
    sealed?.schema !== ENCRYPTED_CHAT_SCHEMA ||
    sealed.threadId !== route.threadId ||
    sealed.senderPrismId !== peer ||
    !hasGroupRecipients(route, sealed.recipients)
  )
    throw new Error('Unexpected chat envelope');
  const inner = (await open(sealed)) as { type?: string; event?: StitchThreadEvent } | null;
  const ev = inner?.event;
  if (
    inner?.type !== 'verdant/thread-event/1' ||
    !ev ||
    ev.kind !== 'message' ||
    ev.id !== env.payload.eventId ||
    ev.threadId !== route.threadId ||
    ev.senderPrismId !== peer ||
    ev.mlsEpoch !== thread!.mlsEpoch
  )
    throw new Error('Unexpected inner chat event');
  const verdict = await verifyStitchThreadEvent({ event: ev, thread: thread!, pinnedKeys: pins });
  if (!verdict.ok) throw new Error(verdict.reason);
  return ev;
}

export async function acknowledgeVisible(
  route: PairedPushRoute,
  owner: PrismInstanceIdentity,
  eventId: string,
  envelopeId: string,
): Promise<void> {
  const receipt = await createSignedEnvelopeV2(owner, {
    destinationKeyId: pushTopic(route),
    deliveryClass: 'ephemeral',
    payloadKind: 'ack',
    inReplyTo: envelopeId,
    ttlMs: 60000,
    payload: { op: 'displayed', eventId },
  });
  const res = await fetch(route.url + '/mailbox/receipt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(4000),
    body: JSON.stringify(receipt),
  });
  if (!res.ok) throw new Error('Display receipt was not accepted');
}

// The transport ACK is earlier. Only an intersecting row in a foreground document supplies this receipt.
export function observeVisibleChatReplies(
  timeline: HTMLElement,
  report: (id: string) => void,
): () => void {
  const visible = new Map<string, HTMLElement>();
  const reportVisible = () => {
    if (document.visibilityState !== 'visible') return;
    for (const [id, row] of visible) {
      if (!row.isConnected || !row.getClientRects().length) continue;
      if (row.checkVisibility && !row.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
        continue;
      report(id);
    }
  };
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const row = entry.target as HTMLElement;
        const id = row.dataset.pairedReply;
        if (!id) continue;
        if (entry.isIntersecting && entry.intersectionRatio > 0) visible.set(id, row);
        else visible.delete(id);
      }
      reportVisible();
    },
    { root: null },
  );
  for (const element of timeline.querySelectorAll('[data-paired-reply]')) observer.observe(element);
  document.addEventListener('visibilitychange', reportVisible);
  return () => {
    observer.disconnect();
    document.removeEventListener('visibilitychange', reportVisible);
  };
}

export async function followPairedReplies(
  route: PairedPushRoute,
  owner: PrismInstanceIdentity,
  receive: (value: unknown) => Promise<void>,
  signal: AbortSignal,
  onState?: (online: boolean) => void,
): Promise<void> {
  let cursor = 0,
    backoff = 250;
  while (!signal.aborted) {
    try {
      const proof = await createSignedEnvelopeV2(owner, {
        destinationKeyId: pushTopic(route),
        deliveryClass: 'ephemeral',
        payloadKind: 'ack',
        inReplyTo: route.grant.grantId,
        ttlMs: 30000,
        payload: { op: 'open-chat-stream', since: cursor },
      });
      const response = await fetch(
        route.url + '/mailbox/' + encodeURIComponent(pushTopic(route)) + '/stream',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          signal,
          redirect: 'error',
          credentials: 'omit',
          body: JSON.stringify(proof),
        },
      );
      if (
        !response.ok ||
        !response.body ||
        !response.headers.get('Content-Type')?.startsWith('text/event-stream')
      )
        throw new Error('Chat stream unavailable');
      onState?.(true);
      backoff = 250;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary;
          while ((boundary = buffer.indexOf('\n\n')) >= 0) {
            const lines = buffer.slice(0, boundary).split('\n');
            buffer = buffer.slice(boundary + 2);
            const sequence = Number(lines.find((l) => l.startsWith('id: '))?.slice(4));
            const data = lines.find((l) => l.startsWith('data: '))?.slice(6);
            if (Number.isSafeInteger(sequence) && sequence > cursor && data) {
              await receive(JSON.parse(data));
              cursor = sequence;
            }
          }
          if (buffer.length > 2 * 1024 * 1024 + 4096) throw new Error('Chat frame exceeds size limit');
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    } catch {
      /* Reconnect from the last completed frame after a disconnect. */
    }
    onState?.(false);
    if (signal.aborted) break;
    await new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        resolve();
      };
      const timer = setTimeout(finish, backoff);
      signal.addEventListener('abort', finish, { once: true });
      if (signal.aborted) finish();
    });
    backoff = Math.min(backoff * 2, 10000);
  }
}
