// Installed predecessor policy owns both pins. A missing record can arrive later.
export function assessorPinIssue(pins) {
  if (pins != null && (typeof pins !== 'object' || Array.isArray(pins))) {
    return {state: 'refused', reason: 'malformed approved assessor binding'};
  }
  const {assessorBindingId, assessorBindingSha256} = pins ?? {};
  if ((assessorBindingId != null && (typeof assessorBindingId !== 'string' || !assessorBindingId.trim())) ||
      (assessorBindingSha256 != null && (typeof assessorBindingSha256 !== 'string' ||
        assessorBindingSha256.length !== 64 || !/^[0-9a-f]{64}$/.test(assessorBindingSha256)))) {
    return {state: 'refused', reason: 'malformed approved assessor binding'};
  }
  if (assessorBindingId == null || assessorBindingSha256 == null) {
    return {state: 'pending', reason: 'missing approved assessor binding'};
  }
  return null;
}

// The trusted reader returns bytes, absence, or an explicitly temporary read outcome.
export async function resolvePinnedAssessorKey(pins, readBinding) {
  const issue = assessorPinIssue(pins);
  if (issue) return issue;
  const {assessorBindingId, assessorBindingSha256} = pins;
  try {
    const enrolled = await readBinding(assessorBindingId, assessorBindingSha256);
    if (enrolled?.state === 'temporarily-unavailable') {
      return {state: 'pending', reason: 'assessor binding temporarily unavailable'};
    }
    if (enrolled == null) return {state: 'pending', reason: 'missing enrolled assessor binding'};

    if (!(ArrayBuffer.isView(enrolled) && enrolled.BYTES_PER_ELEMENT === 1) && !Array.isArray(enrolled)) {
      return {state: 'refused', reason: 'invalid assessor binding bytes'};
    }
    const bytes = Uint8Array.from(enrolled);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const digest = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    if (digest !== assessorBindingSha256) {
      return {state: 'refused', reason: 'assessor binding digest differs'};
    }

    const binding = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
    const jwk = binding?.signature_trust_root;
    if (binding?.schema !== 'prismpm/authority-binding/1' || binding.id !== assessorBindingId ||
        binding.source_role !== 'normative' || !jwk || Object.keys(jwk).sort().join(',') !== 'crv,kty,x,y' ||
        jwk.kty !== 'EC' || jwk.crv !== 'P-256') {
      return {state: 'refused', reason: 'invalid assessor binding'};
    }
    const assessorKey = await crypto.subtle.importKey(
      'jwk', jwk, {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify']
    );
    return {state: 'resolved', assessorKey, publicKeyJwk: jwk};
  } catch (error) {
    return {state: 'refused', reason: error instanceof Error ? error.message : String(error)};
  }
}
