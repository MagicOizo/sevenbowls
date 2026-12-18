import {
  type KeyObject,
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign as signData,
} from 'node:crypto';

/**
 * A passkey authenticator in software, for the tests (Slice 7): it answers
 * the options of the API exactly as a browser with a platform authenticator
 * would — ES256 key, attestation `none`, discoverable, user verified — and can
 * be told to get things wrong. Built by hand so the tests check our handling
 * of real WebAuthn bytes, not a mock of the library.
 */

/** Minimal CBOR: unsigned and negative integers, byte and text strings, maps. */
type CborValue = number | Uint8Array | string | Map<CborValue, CborValue>;

function head(major: number, length: number): Buffer {
  if (length < 24) return Buffer.from([(major << 5) | length]);
  if (length < 0x100) return Buffer.from([(major << 5) | 24, length]);
  if (length < 0x10000) {
    const out = Buffer.alloc(3);
    out[0] = (major << 5) | 25;
    out.writeUInt16BE(length, 1);
    return out;
  }
  const out = Buffer.alloc(5);
  out[0] = (major << 5) | 26;
  out.writeUInt32BE(length, 1);
  return out;
}

export function cbor(value: CborValue): Buffer {
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === 'string') {
    const bytes = Buffer.from(value, 'utf8');
    return Buffer.concat([head(3, bytes.length), bytes]);
  }
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), value]);
  const parts: Buffer[] = [head(5, value.size)];
  for (const [key, entry] of value) parts.push(cbor(key), cbor(entry));
  return Buffer.concat(parts);
}

const b64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64url');
const sha256 = (data: Uint8Array | string): Buffer => createHash('sha256').update(data).digest();

/** The parts of the options the authenticator reads. */
interface CreationOptions {
  challenge: string;
  rp: { id?: string };
  user: { id: string };
}

interface RequestOptions {
  challenge: string;
  rpId?: string;
}

/** What a test can make go wrong. */
export interface Tweaks {
  /** The origin the "browser" reports; default the expected one. */
  origin?: string;
  /** The RP ID the authenticator hashes; default the one in the options. */
  rpId?: string;
  /** Leave out user verification (no PIN, no fingerprint). */
  noUserVerification?: boolean;
  /** Answer another challenge than the one asked. */
  challenge?: string;
  /** A different attestation: `packed` with a certificate chain. */
  attestationWithCertificate?: boolean;
  /** Another user handle than the one stored. */
  userHandle?: string;
  /** Sign with this counter instead of the next one. */
  counter?: number;
}

const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_BE = 0x08;
const FLAG_BS = 0x10;
const FLAG_AT = 0x40;

/** One credential the authenticator holds. */
export interface SoftCredential {
  id: Buffer;
  privateKey: KeyObject;
  userHandle: string;
  rpId: string;
  counter: number;
}

export class SoftAuthenticator {
  readonly credentials: SoftCredential[] = [];

  constructor(readonly origin: string) {}

  /** Answers `navigator.credentials.create()`; the new credential is kept. */
  register(options: CreationOptions, tweaks: Tweaks = {}): Record<string, unknown> {
    const rpId = tweaks.rpId ?? options.rp.id ?? '';
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' });
    const coseKey = cbor(
      new Map<CborValue, CborValue>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, Buffer.from(jwk.x ?? '', 'base64url')],
        [-3, Buffer.from(jwk.y ?? '', 'base64url')],
      ]),
    );
    const id = randomBytes(16);
    const credentialLength = Buffer.alloc(2);
    credentialLength.writeUInt16BE(id.length);
    const flags = FLAG_UP | FLAG_AT | FLAG_BE | FLAG_BS | (tweaks.noUserVerification ? 0 : FLAG_UV);
    const authData = Buffer.concat([
      sha256(rpId),
      Buffer.from([flags]),
      Buffer.alloc(4), // counter 0, as synced passkeys report
      Buffer.alloc(16), // AAGUID: none given
      credentialLength,
      id,
      coseKey,
    ]);
    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: 'webauthn.create',
        challenge: tweaks.challenge ?? options.challenge,
        origin: tweaks.origin ?? this.origin,
        crossOrigin: false,
      }),
    );
    const attStmt = tweaks.attestationWithCertificate
      ? new Map<CborValue, CborValue>([
          ['alg', -7],
          [
            'sig',
            signData('sha256', Buffer.concat([authData, sha256(clientDataJSON)]), privateKey),
          ],
          ['x5c', new Map()],
        ])
      : new Map<CborValue, CborValue>();
    const attestationObject = cbor(
      new Map<CborValue, CborValue>([
        ['fmt', tweaks.attestationWithCertificate ? 'packed' : 'none'],
        ['attStmt', attStmt],
        ['authData', authData],
      ]),
    );
    this.credentials.push({ id, privateKey, userHandle: options.user.id, rpId, counter: 0 });
    return {
      id: b64url(id),
      rawId: b64url(id),
      type: 'public-key',
      response: {
        clientDataJSON: b64url(clientDataJSON),
        attestationObject: b64url(attestationObject),
        transports: ['internal', 'hybrid'],
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform',
    };
  }

  /** Answers `navigator.credentials.get()` with a credential (default: the newest). */
  authenticate(
    options: RequestOptions,
    tweaks: Tweaks = {},
    credential: SoftCredential | undefined = this.credentials.at(-1),
  ): Record<string, unknown> {
    if (!credential) throw new Error('The authenticator holds no credential');
    const rpId = tweaks.rpId ?? options.rpId ?? credential.rpId;
    credential.counter = tweaks.counter ?? credential.counter + 1;
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(credential.counter);
    const flags = FLAG_UP | FLAG_BE | FLAG_BS | (tweaks.noUserVerification ? 0 : FLAG_UV);
    const authData = Buffer.concat([sha256(rpId), Buffer.from([flags]), counter]);
    const clientDataJSON = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge: tweaks.challenge ?? options.challenge,
        origin: tweaks.origin ?? this.origin,
        crossOrigin: false,
      }),
    );
    const signature = signData(
      'sha256',
      Buffer.concat([authData, sha256(clientDataJSON)]),
      credential.privateKey,
    );
    return {
      id: b64url(credential.id),
      rawId: b64url(credential.id),
      type: 'public-key',
      response: {
        clientDataJSON: b64url(clientDataJSON),
        authenticatorData: b64url(authData),
        signature: b64url(signature),
        userHandle: tweaks.userHandle ?? credential.userHandle,
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform',
    };
  }
}
