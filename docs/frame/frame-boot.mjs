/**
 * VerdantUI Blank Frame Runtime (`public/frame/frame-boot.mjs`)
 *
 * Loads VerdantUI inside a composable Blank Frame (`frame-sw.js` VFS + live real-time stream)
 * so every part of VerdantUI receives real-time updates without reloading the page.
 */

const LIVE_EVENTS = [
  'snapshot',
  'coordination.message',
  'proposal.created',
  'proposal.decided',
  'generator.admitted',
  'prism.generated',
  'composition.promoted',
  'decision.recorded',
];

const statusEl = document.getElementById('frame-status');
const detailEl = document.getElementById('frame-detail');
const liveDotEl = document.getElementById('frame-live-dot');
const iframeEl = document.getElementById('verdant-lifted-frame');
const mountEl = document.getElementById('frame-mount');
const badgeEl = document.getElementById('frame-badge');

let lastEnvelope = null;
let appReady = false;

function setStatus(status, detail, live = false) {
  if (statusEl) statusEl.textContent = status;
  if (detailEl) detailEl.textContent = detail;
  if (liveDotEl) {
    liveDotEl.dataset.live = live ? 'true' : 'false';
  }
}

function forwardToApp(envelope) {
  lastEnvelope = envelope;
  const st = envelope?.state;
  if (st && badgeEl) {
    const rev = st.composition?.version ? `Rev ${st.composition.version}` : 'Live';
    const theme = st.composition?.designTokens?.themeName ? ` · ${st.composition.designTokens.themeName}` : '';
    const pending = st.pendingProposals?.length ?? 0;
    badgeEl.textContent = `${rev}${theme}${pending > 0 ? ` · ${pending} pending` : ''}`;
  }
  if (iframeEl?.contentWindow && appReady) {
    try {
      iframeEl.contentWindow.postMessage({ type: 'VERDANT_FRAME_UPDATE', envelope }, window.location.origin);
    } catch {
      // Same-origin frame bridge
    }
  }
}

async function registerFrameVfsWorker() {
  if (!('serviceWorker' in navigator)) return false;
  try {
    await navigator.serviceWorker.register('./frame-sw.js', { scope: './' });
    await navigator.serviceWorker.ready;
    return true;
  } catch {
    return false;
  }
}

async function bootFrame() {
  setStatus('Starting VerdantUI Frame…', 'Preparing real-time workspace frame without static reload.');
  await registerFrameVfsWorker();

  let pinInfo = null;
  try {
    const res = await fetch('./frame-pin.json', { cache: 'no-store' });
    if (res.ok) pinInfo = await res.json();
  } catch {
    // Optional pin
  }

  // Mount the live VerdantUI app inside the Blank Frame
  if (iframeEl && mountEl) {
    iframeEl.src = '../index.html';
    mountEl.hidden = false;
  }

  window.addEventListener('message', (evt) => {
    if (evt.origin !== window.location.origin) return;
    const data = evt.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'VERDANT_APP_READY') {
      appReady = true;
      if (lastEnvelope) forwardToApp(lastEnvelope);
    } else if (data.type === 'VERDANT_LIVE_EVENT' && data.envelope) {
      forwardToApp(data.envelope);
    }
  });

  if (typeof BroadcastChannel !== 'undefined') {
    const bc = new BroadcastChannel('verdant-live-v1');
    bc.onmessage = (evt) => {
      if (evt.data?.type === 'VERDANT_LIVE_STATE' && evt.data.envelope) {
        forwardToApp(evt.data.envelope);
      }
    };
  }

  // Connect persistent real-time SSE channel to push updates into the framed app with zero reloads
  if (typeof EventSource !== 'undefined') {
    const connect = () => {
      const es = new EventSource('/_verdant/events');
      const handle = (ev) => {
        try {
          const envelope = JSON.parse(ev.data);
          setStatus(
            'VerdantUI Live Frame',
            pinInfo?.releaseVersion
              ? `Real-time updates active · v${pinInfo.releaseVersion}`
              : 'Real-time updates active · zero reload',
            true,
          );
          forwardToApp(envelope);
        } catch {
          // Ignore malformed event
        }
      };
      for (const name of LIVE_EVENTS) es.addEventListener(name, handle);
      es.onerror = () => {
        es.close();
        setStatus('VerdantUI Frame', 'Offline or mirror mode — reconnecting for live updates…', false);
        setTimeout(connect, 5000);
      };
    };
    connect();
  } else {
    setStatus('VerdantUI Frame', 'Loaded inside composable frame.', false);
  }
}

void bootFrame();
