// Prism's content script advertises its isolated-world reader on the hosted page.
const HOST_ORIGIN = 'https://afflom.github.io';
const RECORD_MIME = 'application/vnd.ipfs.ipns-record';
const MAX_RECORD_BYTES = 10 * 1024; // IPNS Record specification maximum encoded size.

/** A null result selects the ordinary GET for this same gateway. */
export async function readPrismIpnsRecord(
  gateway: string,
  name: string,
  timeoutMs = 14_000,
): Promise<Response | null> {
  if (
    typeof window === 'undefined' ||
    window.top !== window ||
    window.location.origin !== HOST_ORIGIN ||
    !window.location.pathname.startsWith('/VerdantUI/') ||
    window.document.documentElement.dataset.prismIpnsBridge !== '1'
  ) return null;

  const requestId = crypto.randomUUID();
  const msg = await new Promise<Record<string, unknown> | null>((resolve, reject) => {
    function done() {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
    }
    function onMessage(event: MessageEvent) {
      const data = event.data;
      if (event.source !== window || event.origin !== HOST_ORIGIN ||
          data?.source !== 'prism-extension' || data.type !== 'prism-ipns-result' ||
          data.requestId !== requestId || data.gateway !== gateway || data.name !== name) return;
      done();
      resolve(data);
    }
    const timer = setTimeout(() => {
      done();
      // Disabling or uninstalling Prism can leave its DOM marker on an already-open tab.
      resolve(null);
    }, timeoutMs);
    window.addEventListener('message', onMessage);
    try {
      window.postMessage({ source: 'verdant-ui', type: 'prism-ipns-read', requestId, gateway, name }, HOST_ORIGIN);
    } catch (err) {
      done();
      reject(err);
    }
  });
  if (msg === null || msg.error === 'disabled' || msg.error === 'bridge-unavailable') return null;
  if (msg.ok !== true) {
    // Feed HTTP failures into the same cooldown policy as native gateway reads.
    if (Number.isInteger(msg.status) && Number(msg.status) >= 400 && Number(msg.status) <= 599) {
      return new Response(null, { status: Number(msg.status) });
    }
    const status = typeof msg.status === 'number' && msg.status > 0 ? `HTTP ${msg.status}: ` : '';
    throw new Error(status + (typeof msg.error === 'string' ? msg.error : 'Prism IPNS read failed'));
  }
  if (msg.status !== 200 || typeof msg.contentType !== 'string' ||
      msg.contentType.split(';')[0].trim().toLowerCase() !== RECORD_MIME ||
      typeof msg.recordBase64 !== 'string' || !msg.recordBase64.length ||
      msg.recordBase64.length > 4 * Math.ceil(MAX_RECORD_BYTES / 3)) {
    throw new Error('Invalid Prism IPNS record response');
  }
  const bytes = Uint8Array.from(atob(msg.recordBase64), c => c.charCodeAt(0));
  if (bytes.byteLength > MAX_RECORD_BYTES) throw new Error('Oversize Prism IPNS record');
  return new Response(bytes, { headers: { 'Content-Type': RECORD_MIME } });
}
