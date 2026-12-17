/** BA17, BA20, BA44: the brief at its time, quiet hours, Web Push with counts only, the phone's Today. */
import { createDecipheriv, createECDH, createHmac, createPublicKey, verify } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AssistantPushPayload, AssistantTaskCard } from "@t3lab/protocol";
import { assistantRpc } from "../src/api/assistantRpc.js";
import { allowedEndpoint, encryptPayload, makeVapidKeys, vapidAuth, type PushFetch } from "../src/assistant/push.js";
import { setup } from "./assistantHelpers.js";

afterEach(() => vi.useRealTimers());

const hmac = (k: Buffer, d: Buffer) => createHmac("sha256", k).update(d).digest();

/** A phone: its key pair and auth secret, and the decryption the browser does (RFC 8291). */
function phone() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = Buffer.from("0123456789abcdef");
  const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/abc123", keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } };
  const decrypt = (body: Buffer): unknown => {
    const salt = body.subarray(0, 16);
    const idlen = body[20]!;
    const asPublic = body.subarray(21, 21 + idlen);
    const ct = body.subarray(21 + idlen);
    const shared = ecdh.computeSecret(asPublic);
    const ikm = hmac(hmac(auth, shared), Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), asPublic, Buffer.from([1])]));
    const prk = hmac(salt, ikm);
    const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
    const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
    const d = createDecipheriv("aes-128-gcm", cek, nonce);
    d.setAuthTag(ct.subarray(ct.length - 16));
    const plain = Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]);
    expect(plain[plain.length - 1]).toBe(2);
    return JSON.parse(plain.subarray(0, plain.length - 1).toString());
  };
  return { sub, decrypt };
}

describe("Web Push (BA20)", () => {
  it("encrypts for the phone (aes128gcm) and signs a VAPID token the push service can check", () => {
    const p = phone();
    expect(p.decrypt(encryptPayload(Buffer.from(JSON.stringify({ kind: "brief", counts: { needsYou: 3 } })), p.sub))).toEqual({ kind: "brief", counts: { needsYou: 3 } });
    const keys = makeVapidKeys();
    const auth = vapidAuth(p.sub.endpoint, keys, Date.parse("2026-12-17T00:00:00Z"));
    const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(auth)!;
    expect(JSON.parse(Buffer.from(m[2]!, "base64url").toString())).toMatchObject({ aud: "https://fcm.googleapis.com" });
    const pub = Buffer.from(m[4]!, "base64url");
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") }, format: "jwk" });
    expect(verify("sha256", Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(m[3]!, "base64url"))).toBe(true);
  });

  it("calls only known push services over https", () => {
    expect(allowedEndpoint("https://fcm.googleapis.com/fcm/send/x")).toBe(true);
    expect(allowedEndpoint("https://web.push.apple.com/QW")).toBe(true);
    expect(allowedEndpoint("https://wns2-db5p.notify.windows.com/w/?token=x")).toBe(true);
    expect(allowedEndpoint("http://fcm.googleapis.com/x")).toBe(false);
    expect(allowedEndpoint("https://evil.example.com/x")).toBe(false);
    expect(allowedEndpoint("https://192.168.1.10/x")).toBe(false);
  });
});

function withPhone(o: { policyPush?: boolean; start?: string } = {}) {
  const s = setup({ start: o.start ?? "2026-12-17T00:00:00.000Z", policy: { assistant: () => true, source: () => true, cloud: () => true, push: () => o.policyPush ?? true } });
  const posts: { url: string; body: Buffer }[] = [];
  const fetchFn: PushFetch = async (url, init) => {
    posts.push({ url, body: init.body });
    return { status: 201 };
  };
  (s.service as unknown as { d: { pushFetch: PushFetch } }).d.pushFetch = fetchFn;
  const p = phone();
  return { ...s, posts, p };
}

describe("brief and push (BA17, BA44)", () => {
  it("at 07:15 on a weekday the brief is made once and pushed with counts only; nothing in quiet hours", async () => {
    // The test clock runs in the PC's time zone: set the local time.
    const { service, project, posts, p, clock } = withPhone();
    clock.t = new Date(2026, 11, 17, 6, 0).getTime();
    await assistantRpc({ assistant: service, deviceId: "dev_1" }, "assistant.push.subscribe", { ...p.sub, lang: "vi" });
    await assistantRpc({ assistant: service }, "assistant.brief.set", { push: true, quietStart: "20:00", quietEnd: "07:00" });
    service.add(project.id, "Gửi bản vẽ tầng 12 hôm nay");
    // 06:00 is quiet: an instant push for a card due today waits.
    await new Promise((r) => setTimeout(r, 0));
    expect(posts.length).toBe(0);
    clock.t = new Date(2026, 11, 17, 7, 14).getTime();
    expect(await service.tickBrief()).toBeUndefined();
    clock.t = new Date(2026, 11, 17, 7, 15).getTime();
    const b = await service.tickBrief();
    expect(b?.counts.needsYou).toBe(1);
    expect(posts.length).toBe(1);
    const payload = p.decrypt(posts[0]!.body) as AssistantPushPayload;
    expect(payload).toEqual({ kind: "brief", counts: { needsYou: 1, dueToday: 1, overdue: 0 }, lang: "vi" });
    expect(JSON.stringify(payload)).not.toMatch(/tầng|bản vẽ/);
    clock.t = new Date(2026, 11, 17, 7, 16).getTime();
    expect(await service.tickBrief()).toBeUndefined();
    const got = (await assistantRpc({ assistant: service }, "assistant.brief.get", {})) as { last?: unknown; phones: number };
    expect(got.phones).toBe(1);
    expect(got.last).toBeDefined();
  });

  it("an instant push once per card per day, outside quiet hours", async () => {
    const { service, project, posts, p, clock } = withPhone();
    clock.t = new Date(2026, 11, 17, 10, 0).getTime();
    await assistantRpc({ assistant: service, deviceId: "dev_1" }, "assistant.push.subscribe", { ...p.sub, lang: "en" });
    await assistantRpc({ assistant: service }, "assistant.brief.set", { push: true });
    const { cardIds } = service.add(project.id, "Send the L12 drawings today");
    await vi.waitFor(() => expect(posts.length).toBe(1));
    expect((p.decrypt(posts[0]!.body) as AssistantPushPayload).kind).toBe("card");
    // The same card again the same day: no second push.
    await (service as unknown as { instantPush(ids: string[]): Promise<void> }).instantPush(cardIds);
    expect(posts.length).toBe(1);
  });

  it("the policy turns push off: the switch and the subscription are refused", async () => {
    const { service, p } = withPhone({ policyPush: false });
    await expect(assistantRpc({ assistant: service }, "assistant.brief.set", { push: true })).rejects.toMatchObject({ code: "forbidden" });
    await expect(assistantRpc({ assistant: service, deviceId: "dev_1" }, "assistant.push.subscribe", { ...p.sub, lang: "en" })).rejects.toMatchObject({ code: "forbidden" });
    expect(((await assistantRpc({ assistant: service }, "assistant.push.key", {})) as { allowed: boolean }).allowed).toBe(false);
  });

  it("a subscription to an unknown host is refused; only a device subscribes", async () => {
    const { service, p } = withPhone();
    await expect(assistantRpc({ assistant: service, deviceId: "dev_1" }, "assistant.push.subscribe", { ...p.sub, endpoint: "https://evil.example.com/x", lang: "en" })).rejects.toMatchObject({ code: "bad_request" });
    await expect(assistantRpc({ assistant: service }, "assistant.push.subscribe", { ...p.sub, lang: "en" })).rejects.toMatchObject({ code: "bad_request" });
  });
});

describe("the phone's Today (BA17, BA36)", () => {
  it("lists the brief and open tasks of every project; a tap on the phone shows on the PC", async () => {
    const { service, project } = withPhone();
    const { cardIds } = service.add(project.id, "Check the L12 corridor ceiling");
    const t = (await assistantRpc({ assistant: service, deviceId: "dev_1" }, "assistant.phone.today", {})) as { cards: AssistantTaskCard[]; projects: { id: string; name: string }[] };
    expect(t.cards.map((c) => c.id)).toEqual(cardIds);
    expect(t.projects).toEqual([{ id: project.id, name: "Hotel" }]);
    await assistantRpc({ assistant: service, deviceId: "dev_1" }, "assistant.phone.act", { id: cardIds[0]!, action: "done" });
    expect((service.card(cardIds[0]!)!.card as AssistantTaskCard).state).toBe("done");
    const snoozed = (await assistantRpc({ assistant: service }, "assistant.phone.act", { id: (service.add(project.id, "Another L12 task").cardIds[0])!, action: "tomorrow" })) as AssistantTaskCard;
    expect(snoozed.snoozedUntil).toBeDefined();
  });

  it("the weekly zone digest counts per zone", async () => {
    const { service, project } = withPhone();
    service.add(project.id, "Check the L12 corridor ceiling");
    const rows = (await assistantRpc({ assistant: service }, "assistant.digest", { projectId: project.id })) as { zoneId: string | null; open: number }[];
    expect(rows[0]).toMatchObject({ open: 1 });
  });
});
