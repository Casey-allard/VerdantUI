import { useEffect, useRef, useState } from 'react';
import { PenLine } from 'lucide-react';
import {
  readHumanReleaseRequest, signHumanReleaseRequest,
  type HumanReleaseIssuerSession, type HumanReleaseRequest, type HumanReleaseScope,
} from '../engine/verdantHumanReleaseSession';

type Props = {
  scope: HumanReleaseScope;
  session?: HumanReleaseIssuerSession;
  eligible: boolean;
  refusal: string | null;
};
const unavailable = 'This tab cannot verify a signing request from the release issuer.';

export function VerdantReleaseSignatureAction({ scope, session, eligible, refusal }: Props) {
  const { threadId, viewerPrismId, proposalId, revisionDigest } = scope;
  const [view, setView] = useState<{session: HumanReleaseIssuerSession; request: HumanReleaseRequest} | null>(null);
  const [feedback, setFeedback] = useState('');
  const [sending, setSending] = useState(false);
  const [admitted, setAdmitted] = useState('');
  const [refresh, setRefresh] = useState(0);
  const busy = useRef(false);
  const generation = useRef(0);

  useEffect(() => {
    ++generation.current;
    setFeedback('');
    setAdmitted('');
    return () => { ++generation.current; };
  }, [session, threadId, viewerPrismId, proposalId, revisionDigest]);

  useEffect(() => {
    let sequence = 0;
    setView(null);
    if (!session || session.principalPrismId !== viewerPrismId || !threadId || !eligible) return;
    let mounted = true;
    const read = async () => {
      const seq = ++sequence;
      setView(null);
      try {
        const request = await readHumanReleaseRequest(session, {threadId, viewerPrismId, proposalId, revisionDigest});
        if (mounted && sequence === seq) setView(request ? {session, request} : null);
      } catch {
        // No authenticated issuer response keeps the action pending.
      }
    };
    let unsubscribe: (() => void) | undefined;
    try { unsubscribe = session.subscribe(threadId, () => { void read(); }); void read(); }
    catch { setView(null); }
    return () => { mounted = false; unsubscribe?.(); };
  }, [session, threadId, viewerPrismId, proposalId, revisionDigest, eligible, refresh]);

  const shown = view && view.session === session && view.request.proposalId === proposalId &&
    view.request.revisionDigest === revisionDigest ? view.request : null;
  const disabled = !eligible || !shown || !session || session.principalPrismId !== viewerPrismId ||
    sending || Boolean(admitted);
  const sign = async () => {
    if (disabled || busy.current || !session || !shown) return;
    busy.current = true;
    setSending(true);
    setFeedback('');
    const current = generation.current;
    try {
      const id = await signHumanReleaseRequest(session, scope, shown, () => generation.current === current);
      if (generation.current === current) setAdmitted(id);
    } catch (error) {
      if (generation.current === current) {
        setView(null);
        setFeedback(error instanceof Error ? error.message : 'The issuer could not confirm this signature.');
      }
    } finally { busy.current = false; setSending(false); }
  };

  return <>
    <button type="button" data-testid={`proposal-sign-${proposalId}`} disabled={disabled} aria-disabled={disabled}
      title={refusal ?? (shown ? 'Sign the displayed release request' : unavailable)} onClick={() => void sign()}
      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0F5132] px-3.5 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
      <PenLine className="h-3.5 w-3.5" /> Sign as steward of releases
    </button>
    {shown && !admitted && <span className="text-xs break-all">
      Request {shown.id} · revision {shown.revisionDigest} · run {shown.runId} · commit {shown.candidateCommit} · tree {shown.candidateTree}
    </span>}
    {admitted ? <span role="status">Signature admitted by the issuer ({admitted}).</span>
      : feedback ? <span role="status">{feedback}</span>
      : eligible && !shown && <span role="status">{unavailable}</span>}
    {session && eligible && !sending && !admitted && !shown &&
      <button type="button" className="text-xs underline" onClick={() => setRefresh(n => n + 1)}>Check issuer request</button>}
  </>;
}
