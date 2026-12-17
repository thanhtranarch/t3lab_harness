/**
 * Web Push to paired phones (roadmap/ab-bim-assistant.md AB.8, card BA20). The VAPID key is made
 * and kept on this PC (never a website or a worker). A payload carries counts only, encrypted for
 * the phone (RFC 8291, aes128gcm); the push service sees nothing of the project. Only the known push
 * services are called, so a phone cannot make the PC post to any other address.
 */
import { createCipheriv, createECDH, createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign, type JsonWebKey } from "node:crypto";

/** The push services of Chrome / Android, Firefox, Safari / iOS and Edge / Windows. */
export const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];

export interface PushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface VapidKeys {
  /** The private key as a JWK (P-256). Stays in the Core's database. */
  privateJwk: JsonWebKey;
  /** The public key, uncompressed point, base64url: the phone's `applicationServerKey`. */
  publicKey: string;
}

const b64u = (b: Buffer | Uint8Array) => Buffer.from(b).toString("base64url");
const fromB64u = (s: string) => Buffer.from(s, "base64url");

/** A new VAPID key pair (ECDSA P-256). */
export function makeVapidKeys(): VapidKeys {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" });
  const pub = Buffer.concat([Buffer.from([4]), fromB64u(jwk.x!), fromB64u(jwk.y!)]);
  return { privateJwk: jwk, publicKey: b64u(pub) };
}

/** A push endpoint may be called: https on a known push service. */
export function allowedEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.port && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

/** The VAPID Authorization header (RFC 8292) for an endpoint, valid 12 hours. */
export function vapidAuth(endpoint: string, keys: VapidKeys, now = Date.now(), subject = "https://github.com/thanhtranarch/t3lab_harness"): string {
  const aud = new URL(endpoint).origin;
  const header = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const key = createPrivateKey({ key: keys.privateJwk, format: "jwk" });
  const sig = sign("sha256", Buffer.from(`${header}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${keys.publicKey}`;
}

const hmac = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest();

/** Encrypts a payload for one subscription (RFC 8291, one aes128gcm record). */
export function encryptPayload(payload: Buffer, sub: PushSubscription, o: { salt?: Buffer; ecdh?: ReturnType<typeof createECDH> } = {}): Buffer {
  const uaPublic = fromB64u(sub.keys.p256dh);
  const authSecret = fromB64u(sub.keys.auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error("Bad push subscription keys");
  const ecdh = o.ecdh ?? createECDH("prime256v1");
  if (!o.ecdh) ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
  const salt = o.salt ?? randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, body]);
}

export type PushFetch = (url: string, init: { method: "POST"; headers: Record<string, string>; body: Buffer }) => Promise<{ status: number }>;

export type PushResult = "sent" | "gone" | "failed";

/** Sends one payload. 404 or 410: the phone dropped the subscription ("gone"). */
export async function sendPush(sub: PushSubscription, payload: object, keys: VapidKeys, fetchFn: PushFetch, now = Date.now()): Promise<PushResult> {
  if (!allowedEndpoint(sub.endpoint)) return "failed";
  const body = encryptPayload(Buffer.from(JSON.stringify(payload)), sub);
  try {
    const r = await fetchFn(sub.endpoint, {
      method: "POST",
      headers: { authorization: vapidAuth(sub.endpoint, keys, now), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "3600", urgency: "normal" },
      body,
    });
    if (r.status === 404 || r.status === 410) return "gone";
    return r.status >= 200 && r.status < 300 ? "sent" : "failed";
  } catch {
    return "failed";
  }
}
