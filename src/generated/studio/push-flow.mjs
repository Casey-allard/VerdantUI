// Sender flow control for push transfers (Studio.Push.Flow). An Autopush channel keeps a bounded store-and-forward
// queue per subscription, and going past it answers 410 Gone (errno 106) and destroys the subscription instead of
// refusing one message: about 3.5k undrained pushes did (live, 2026-11-30). So a sender keeps at most WINDOW blocks
// outstanding and advances only on the receiver's verdant/push-receipt/1 acks, each naming a block CID. A 410 or 404
// (RFC 8030 sections 7.3 and 8.3) refuses with ERR_CHANNEL_GONE and starts re-registration, a new sealed subscription
// through PROBE; blocks outstanding on the gone channel are lost with it and sent again on the new one. A 429 waits for
// Retry-After (RFC 6585 section 4; RFC 9110 section 10.2.3); a 413 refuses the block with ERR_PAYLOAD_TOO_LARGE. The
// resume cursor is the set of acked CIDs, kept by the caller, so nothing is lost and nothing acked is sent twice.
export const WINDOW = 256;
// Autopush rotated the UAID after 15,000 messages on one drained subscription (Gemini evt-0ed0dc507a8a). So at BUDGET
// sends the sender drains its outstanding blocks, then registers a fresh sealed subscription through PROBE, before any 410.
export const BUDGET = 12000;
export class FlowRefusal extends Error { constructor(code, why) { super('refused ' + code + ': ' + why); this.code = code; } }
// sendBlocks({blocks: [{cid, bytes}], acked: Set, send(bytes) -> {status, retryAfter}, reregister() -> send,
//             receipts: async iterator of acked CIDs, wait(ms), window})
export async function sendBlocks({ blocks, acked = new Set(), send, reregister, nextReceipt, wait = async () => {}, window = WINDOW, budget = BUDGET, onEvent = () => {} }) {
  let outstanding = new Set(), i = 0, resets = 0, used = 0, rotations = 0;
  // p, the lowest index that may be pending, only grows until a gone channel puts its outstanding blocks back.
  let p = 0;
  const pending = () => { while (p < blocks.length && (acked.has(blocks[p].cid) || outstanding.has(blocks[p].cid))) p++; return p < blocks.length ? p : -1; };
  while (pending() >= 0 || outstanding.size > 0) {
    i = pending();
    if (i >= 0 && used >= budget && outstanding.size === 0) { onEvent('rotate', used); send = await reregister(); used = 0; rotations++; continue; }
    if (i >= 0 && outstanding.size < window && used < budget) {
      const b = blocks[i]; const r = await send(b.bytes);
      if (r.status === 201 || r.status === 202) { outstanding.add(b.cid); used++; onEvent('sent', b.cid); continue; }
      if (r.status === 410 || r.status === 404) {
        onEvent('gone', r.status); resets++;
        if (resets > 3) throw new FlowRefusal('ERR_CHANNEL_GONE', 'the channel was gone ' + resets + ' times, so the transfer stops at the cursor');
        send = await reregister(); outstanding = new Set(); used = 0; p = 0; continue;
      }
      if (r.status === 429) { onEvent('wait', r.retryAfter ?? 1); await wait((r.retryAfter ?? 1) * 1000); continue; }
      if (r.status === 413) throw new FlowRefusal('ERR_PAYLOAD_TOO_LARGE', b.cid + ' is over the push service limit; send it through a file manifest');
      throw new FlowRefusal('ERR_PUSH_STATUS', 'the push service answered ' + r.status);
    }
    const cid = await nextReceipt();
    if (cid === null) { if (outstanding.size === 0 && pending() < 0) break; continue; }
    if (outstanding.has(cid)) { outstanding.delete(cid); acked.add(cid); onEvent('ack', cid); }
    else if (!acked.has(cid)) onEvent('stray', cid);
  }
  return { acked: acked.size, resets, rotations };
}
