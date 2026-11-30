import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { VerdantMcpRuntime } from '../../scripts/verdant-mcp-server';
import { sealChatPayload } from './verdantEncryptedChat';

describe('sealed chat to an earlier key of this node', () => {
  it('opens what a peer sealed to the HPKE key from this node’s earlier profile', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'earlierkey-'));
    try {
      const dataDir = join(dir, 'data');
      mkdirSync(dataDir, { recursive: true });
      const rt = new VerdantMcpRuntime({ cwd: dir, dataDir } as never);
      const me = (await (rt as unknown as { ensureInitialized(): Promise<{ prismId: string }> }).ensureInitialized()).prismId;
      const adapter = (rt as unknown as {
        getStudioAdapter(): { tryOpenEncryptedChat(s: unknown): Promise<Record<string, unknown> | null> };
      }).getStudioAdapter();
      const earlier = (await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits'])) as CryptoKeyPair;
      const jwk = await crypto.subtle.exportKey('jwk', earlier.privateKey);
      const sealed = await sealChatPayload({
        threadId: 'thr-test',
        senderPrismId: 'prism:peer-with-old-profile',
        innerPayload: { type: 'verdant/thread-event/1', body: 'hello' },
        recipientHpkeKeys: { [me]: jwk.x! },
      });
      // Planted defect: without the earlier key on this node, the payload stays sealed.
      await assert.rejects(adapter.tryOpenEncryptedChat(sealed), /ERR_AEAD/);
      writeFileSync(join(dataDir, 'hpke-x25519-key.json'), JSON.stringify(jwk));
      const opened = await adapter.tryOpenEncryptedChat(sealed);
      assert.equal(opened?.body, 'hello');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
