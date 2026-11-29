export declare const KIND: Readonly<Record<string, string>>;
export declare const DEVICE_CLASSES: readonly string[];
export declare const KEY_PROTECTION: readonly string[];
export declare const ROLES: readonly ('member' | 'delegate' | 'recovery')[];

export declare class PrismIdError extends Error {
  readonly code: string;
  constructor(code: string, message: string);
}

export interface PrismDeviceRecord {
  readonly kind: string;
  readonly class: string;
  readonly protection: string;
  readonly sign: JsonWebKey;
  readonly encrypt: JsonWebKey;
  readonly presence?: {
    readonly rp: string;
    readonly origin: string;
    readonly key: JsonWebKey;
  };
  readonly [key: string]: unknown;
}

export interface PrismDeviceHandle {
  readonly id: string;
  readonly record: PrismDeviceRecord;
  readonly sign: CryptoKeyPair;
  readonly encrypt: CryptoKeyPair;
  readonly [key: string]: unknown;
}

export interface PrismLogEnvelope {
  readonly body: Record<string, unknown>;
  readonly signer: string;
  readonly sig: string;
  readonly pq?: string;
  readonly presence?: {
    readonly authenticatorData: string;
    readonly clientDataJSON: string;
    readonly signature: string;
  };
}

export interface PrismSession {
  readonly prism: string;
  readonly device: PrismDeviceHandle;
  readonly log: Map<string, PrismLogEnvelope>;
  keyring: Map<string, CryptoKey>;
  readonly [key: string]: unknown;
}

export interface PrismResolvedState {
  readonly prism: string;
  readonly active: readonly string[];
  readonly revoked: readonly string[];
  readonly devices: Readonly<Record<string, PrismDeviceRecord>>;
  readonly roles: Readonly<Record<string, 'member' | 'delegate' | 'recovery'>>;
  readonly scopes: Readonly<Record<string, readonly string[]>>;
  readonly epoch: number;
}

export interface PrismLinkOffer {
  readonly kind: string;
  readonly prism: string;
  readonly role: 'member' | 'delegate';
  readonly scope: readonly string[];
  readonly secret: string;
  readonly expires: number;
}

export interface PrismPendingOffer {
  readonly offer: PrismLinkOffer;
  used: boolean;
}

export interface PrismLinkRequest {
  readonly kind: string;
  readonly prism: string;
  readonly device: PrismDeviceRecord;
  readonly proof: string;
}

export interface PrismLinkResponse {
  readonly kind: string;
  readonly prism: string;
  readonly records: readonly PrismLogEnvelope[];
  readonly personas: readonly unknown[];
  readonly wrap: unknown;
}

export interface PrismBus {
  publish(topic: string, bytes: Uint8Array): Promise<void>;
  subscribe(topic: string, fn: (bytes: Uint8Array) => void): () => void;
  retained(topic: string): Promise<Uint8Array[]>;
  close?(): void;
}

export declare function canonicalJson(value: unknown): string;
export declare function canonicalBytes(value: unknown): Uint8Array;
export declare function kappa(value: unknown): Promise<string>;
export declare function isKappa(text: string): boolean;
export declare function toBase64Url(bytes: Uint8Array): string;
export declare function fromBase64Url(text: string): Uint8Array;

export declare function createDevice(opts?: {
  deviceClass?: string;
  protection?: string;
  presence?: unknown;
}): Promise<PrismDeviceHandle>;
export declare function createPrism(deviceOptions?: {
  deviceClass?: string;
  protection?: string;
  presence?: unknown;
}): Promise<PrismSession>;
export declare function logFromRecords(records: readonly PrismLogEnvelope[]): Promise<Map<string, PrismLogEnvelope>>;
export declare function mergeLogs(
  left: Map<string, PrismLogEnvelope>,
  right: Map<string, PrismLogEnvelope>,
): Map<string, PrismLogEnvelope>;
export declare function resolvePrism(
  prism: string,
  log: Map<string, PrismLogEnvelope>,
): Promise<PrismResolvedState>;
export declare function canSign(
  prism: string,
  log: Map<string, PrismLogEnvelope>,
  deviceId: string,
): Promise<boolean>;
export declare function revokeDevice(
  session: PrismSession,
  deviceId: string,
  opts?: { rotate?: boolean },
): Promise<PrismSession>;

export declare function rendezvousTopic(secret: string): Promise<string>;
export declare function linkCode(secret: string, deviceRecord: PrismDeviceRecord): Promise<string>;
export declare function createLinkOffer(
  session: PrismSession,
  opts: { now: number; ttl?: number; role?: 'member' | 'delegate'; scope?: readonly string[] },
): Promise<{ offer: PrismLinkOffer; uri: string; pending: PrismPendingOffer }>;
export declare function parseLinkUri(uri: string): PrismLinkOffer;
export declare function linkQr(uri: string): { readonly size: number; readonly modules: readonly (readonly boolean[])[] };
export declare function requestLink(device: PrismDeviceHandle, offer: PrismLinkOffer): Promise<PrismLinkRequest>;
export declare function acceptLinkRequest(
  session: PrismSession,
  pending: PrismPendingOffer,
  request: PrismLinkRequest,
  opts: { now: number; confirmCode: string },
): Promise<{ session: PrismSession; response: PrismLinkResponse }>;
export declare function completeLink(
  device: PrismDeviceHandle,
  offer: PrismLinkOffer,
  response: PrismLinkResponse,
): Promise<PrismSession>;

export declare function signAction(
  session: PrismSession,
  action: string,
  payload: Record<string, unknown>,
  opts: { now: number; audience: string; presence?: unknown },
): Promise<PrismLogEnvelope>;
export declare function verifyAction(
  prism: string,
  log: Map<string, PrismLogEnvelope>,
  envelope: PrismLogEnvelope,
  opts: {
    audience: string;
    now: number;
    window?: number;
    seen?: Set<string>;
    requirePresence?: boolean | readonly string[];
    requirePostQuantum?: boolean;
    bus?: PrismBus;
  },
): Promise<{
  readonly allowed: boolean;
  readonly reason: string;
  readonly device?: PrismDeviceRecord;
  readonly role?: 'member' | 'delegate' | 'recovery';
}>;

export declare function publishLog(session: PrismSession, bus: PrismBus): Promise<void>;
export declare function heardLog(
  prism: string,
  log: Map<string, PrismLogEnvelope>,
  bus: PrismBus,
  opts?: { own?: boolean },
): Promise<Map<string, PrismLogEnvelope>>;
export declare function logTopic(prism: string): Promise<string>;
export declare function createMemoryBus(): PrismBus;
export declare function createRelayBus(opts?: {
  relay?: string;
  fetchImpl?: typeof fetch;
  WebSocketImpl?: typeof WebSocket;
}): PrismBus;
