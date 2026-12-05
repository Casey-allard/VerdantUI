import {createHash} from 'node:crypto';
import {lstatSync, mkdirSync, realpathSync, unlinkSync} from 'node:fs';
import {createConnection, createServer, type Server, type Socket} from 'node:net';
import {join} from 'node:path';

type UnderLock = <T>(fn: () => Promise<T>) => Promise<T>;

// A private local socket gives one native process possession of the saved UAID.
// Other MCP clients wait for its EOF. The kernel wakes them even after SIGKILL.
export class VerdantNativePushOwner {
  private server?: Server;
  private watcher?: Socket;
  private readonly watchers = new Set<Socket>();
  private generation = 0;
  constructor(
    private readonly dataDir: string,
    private readonly underLock: UnderLock,
    private readonly onChannelChange: () => void,
  ) {}

  // No data or instructions are transferred. The receiver re-reads its own private channel file.
  private handleSignal(socket: Socket, bytes: Buffer) {
    if (bytes.length > 256 || bytes.some(b => b !== 1)) { socket.destroy(); return; }
    this.onChannelChange();
  }

  wakeOwner(): void { if (this.watcher?.writable) this.watcher.write(Buffer.from([1])); }

  wakeClients(): void {
    for (const client of this.watchers) if (client.writable) client.write(Buffer.from([1]));
  }

  private socketPath(): string {
    const name = createHash('sha256').update(realpathSync(this.dataDir)).digest('hex').slice(0, 32);
    if (process.platform === 'win32') return '\\\\.\\pipe\\verdant-push-' + name;
    const uid = process.getuid!();
    const root = join('/tmp', 'verdant-push-owner-' + uid);
    mkdirSync(root, {recursive: true, mode: 0o700});
    const st = lstatSync(root);
    if (!st.isDirectory() || st.uid !== uid || (st.mode & 0o077) !== 0)
      throw new Error('refused: push ownership socket directory must be private to the current user');
    return join(root, name + '.sock');
  }

  async acquire(onOwnerGone: () => void): Promise<boolean> {
    const generation = this.generation;
    return this.underLock(async () => {
      if (generation !== this.generation) return false;
      if (this.server) return true;
      if (this.watcher) return false;
      const path = this.socketPath();
      const existing = createConnection(path);
      const connected = await new Promise<boolean>((resolve, reject) => {
        existing.once('connect', () => resolve(true));
        existing.once('error', (err: NodeJS.ErrnoException) => {
          if (err.code === 'ENOENT' || err.code === 'ECONNREFUSED') resolve(false);
          else reject(err);
        });
      });
      if (generation !== this.generation) { existing.destroy(); return false; }
      if (connected) {
        this.watcher = existing;
        existing.unref();
        existing.on('data', bytes => this.handleSignal(existing,bytes));
        existing.on('error', () => existing.destroy());
        existing.once('close', () => {
          if (this.watcher !== existing) return;
          this.watcher = undefined;
          onOwnerGone();
        });
        return false;
      }
      existing.destroy();
      if (process.platform !== 'win32') {
        try {
          if (!lstatSync(path).isSocket()) throw new Error('refused: push ownership path is not a socket');
          unlinkSync(path);
        }
        catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; }
      }
      const server = createServer((socket) => {
        this.watchers.add(socket);
        socket.unref();
        socket.on('data', bytes => this.handleSignal(socket,bytes));
        socket.on('error', () => socket.destroy());
        socket.once('close', () => this.watchers.delete(socket));
      });
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(path, resolve);
      });
      if (generation !== this.generation) { server.close(); return false; }
      server.unref();
      this.server = server;
      return true;
    });
  }

  close(): void {
    this.generation++;
    const watcher = this.watcher;
    this.watcher = undefined;
    watcher?.destroy();
    this.server?.close();
    this.server = undefined;
    for (const sock of this.watchers) sock.destroy();
    this.watchers.clear();
  }
}
