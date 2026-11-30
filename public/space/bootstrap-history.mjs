// Inputs are viewer-authorized events and authenticated archive-readback records
// supplied by Studio. The view does not enumerate threads or mutate history.
// The signed origin binds each event's original audience and transport class.
export function bootstrapHistory(threadId, events, readbacks) {
  const scope = new Map();
  for (const r of readbacks) {
    if (r.threadId !== threadId || r.kind !== 'verified-bootstrap-archive-readback' ||
        typeof r.archiveDigest !== 'string' || !/^[a-f0-9]{64}$/.test(r.archiveDigest) ||
        !r.originAudience || r.archiveAudience !== r.originAudience ||
        r.archiveSignerAuthorized !== true || r.independentReaderAuthorized !== true) continue;
    const key = JSON.stringify([r.eventId,r.eventDigest,r.originAudience]);
    const prior = scope.get(key);
    scope.set(key,prior === undefined || prior === r.archiveDigest ? r.archiveDigest : null);
  }
  const active = [], archived = [], seen = new Set();
  for (const event of events) {
    if (event.threadId !== threadId) continue;
    const identity = JSON.stringify([event.id,event.digest]);
    if (seen.has(identity)) continue;
    seen.add(identity);
    const binding = JSON.stringify([event.id,event.digest,event.originAudience]);
    if (event.originClass === 'bootstrap-plaintext' && scope.get(binding))
      archived.push({event,archiveDigest:scope.get(binding)});
    else active.push(event);
  }
  return {active,archived};
}
