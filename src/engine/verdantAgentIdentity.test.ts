import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPrismIdentity } from './stitchKernelCustody';
import {
  mintDelegatedAgentIdentity,
  verifyAgentDelegation,
} from './verdantAgentIdentity';

describe('verdantAgentIdentity — VE-70 delegated agent identity & IPNS mailbox export', () => {
  it('mints a verifiable revocable delegated agent identity + Ed25519 IPNS mailbox key as exact 1-line JSON secrets', async () => {
    const alex = await createPrismIdentity({ slug: 'afflom', carrier: 'browser' });
    const minted = await mintDelegatedAgentIdentity({
      delegatorIdentity: alex,
      label: 'Claude Cloud',
      scopes: ['chat', 'propose-branch'],
    });

    // Both exports must be strictly single-line valid JSON
    assert.equal(minted.identityJsonLine.includes('\n'), false);
    assert.equal(minted.mailboxKeyJsonLine.includes('\n'), false);

    const parsedId = JSON.parse(minted.identityJsonLine);
    const parsedMb = JSON.parse(minted.mailboxKeyJsonLine);

    assert.equal(parsedId.schema, 'verdant/prism-identity/1');
    assert.ok(parsedId.prismId.startsWith('prism:claude-cloud-'));
    assert.ok(parsedId.privateKeyJwk?.d);
    assert.equal(parsedId.delegation.schema, 'verdant/ve70-agent-delegation/1');
    assert.equal(parsedId.delegation.delegatorPrismId, alex.prismId);
    assert.equal(parsedId.delegation.revocable, true);
    assert.deepEqual(parsedId.delegation.scopes, ['chat', 'propose-branch']);

    assert.equal(parsedMb.schema, 'verdant/ipns-mailbox-key/1');
    assert.ok(parsedMb.ipnsName.startsWith('k51'));
    assert.ok(parsedMb.privateKeyJwk?.d);
    assert.equal(parsedId.delegation.delegateIpnsName, parsedMb.ipnsName);

    // Public record must never contain privateKeyJwk
    assert.equal('privateKeyJwk' in (minted.publicRecord as unknown as Record<string, unknown>), false);

    // Delegation signature verifies cleanly and rejects tampering
    assert.equal(await verifyAgentDelegation(parsedId.delegation), true);
    assert.equal(
      await verifyAgentDelegation({ ...parsedId.delegation, scopes: ['chat', 'read-custody'] }),
      false,
    );
  });
});
