import type { ApsStatus, ItPolicyState, MicrosoftStatus } from "@t3lab/protocol";
import TestRenderer, { act } from "react-test-renderer";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { CoreContext } from "../core/useCore";
import { AutodeskRow } from "./AutodeskPanel";
import { MicrosoftPanel } from "./MicrosoftPanel";

/** FS12: the app ids from the IT policy file in the two sign-in panels. */
const noop = () => {};
const g = globalThis as Record<string, unknown>;
const saved: Record<string, unknown> = {};
beforeAll(() => {
  for (const k of ["window", "document"]) saved[k] = g[k];
  g.window = Object.assign(new EventTarget(), { open: noop, setTimeout, setInterval, clearInterval });
  g.document = { addEventListener: noop, removeEventListener: noop, visibilityState: "visible", hidden: false, activeElement: null, querySelector: () => null };
});
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) g[k] = v;
});

const GUID = "11111111-2222-3333-4444-555555555555";
const OWN = "99999999-8888-4777-8666-555555555555";
const ms = (o: Partial<MicrosoftStatus>): MicrosoftStatus => ({ tenant: "organizations", redirectUri: "http://localhost", state: "signed-out", grantedScopes: [], persistence: "keychain", phonePairing: false, calls: [], ...o });
const aps = (o: Partial<ApsStatus>): ApsStatus => ({ callbackPort: 47390, callbackUrl: "", scopes: [], state: "signed-out", persistence: "keychain", calls: [], viewerVersion: "1", ...o });
const company: ItPolicyState = { policy: { contact: "IT, ext. 12" }, source: "machine", managed: true };

async function mount(view: JSX.Element, method: string, first: unknown, policy: ItPolicyState) {
  let status = first;
  let push: (s: ItPolicyState) => void = noop;
  const calls: { method: string; params: unknown }[] = [];
  const core = {
    call: async (m: string, params: unknown) => {
      calls.push({ method: m, params });
      if (m === method) return status;
      if (m === "policy.get") return policy;
      if (m.endsWith(".signIn")) return { authorizeUrl: "https://example.com/", opened: true };
      return {};
    },
    onPolicy: (f: (s: ItPolicyState) => void) => ((push = f), noop),
  } as unknown as CoreClient;
  let r!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    r = TestRenderer.create(<CoreContext.Provider value={core}><AppStateContext.Provider value={{ projectId: "" } as unknown as AppState}>{view}</AppStateContext.Provider></CoreContext.Provider>);
  });
  const press = (label: string) => act(async () => void r.root.findAll((n) => n.type === "button" && n.props.children === label)[0]!.props.onClick());
  return {
    r, press, text: () => JSON.stringify(r.toJSON()),
    inputs: () => r.root.findAll((n) => n.type === "input").map((n) => n.props.value as unknown),
    changes: () => calls.map((c) => c.method).filter((m) => /\.(setClient|signIn)$/.test(m)),
    signIns: () => calls.filter((c) => c.method.endsWith(".signIn")).map((c) => c.params),
    policyNow: (s: unknown, p: ItPolicyState) => act(async () => { status = s; push(p); }),
  };
}

describe("Microsoft 365 with ids from the IT policy", () => {
  it("shows them, asks for nothing, connects only on the click, and saves nothing as the user's", async () => {
    const v = await mount(<MicrosoftPanel />, "microsoft.status", ms({ clientId: GUID, tenant: "contoso.com", managed: { clientId: true, tenant: true } }), company);
    expect(v.inputs()).toEqual([]);
    for (const s of [GUID, "contoso.com", "Your organization set the app", "IT, ext. 12"]) expect(v.text()).toContain(s);
    expect(v.changes()).toEqual([]);
    await v.press("Connect");
    expect(v.changes()).toEqual(["microsoft.signIn"]);
    act(() => v.r.unmount());
  });

  it("Connect asks for everything in one call; signed in, Allow all sources does the same (CN02)", async () => {
    const v = await mount(<MicrosoftPanel />, "microsoft.status", ms({ clientId: GUID, builtIn: true }), { policy: {}, source: "none", managed: false });
    await v.press("Connect");
    expect(v.signIns()).toEqual([{ open: false, connect: true }]);
    await v.policyNow(ms({ clientId: GUID, builtIn: true, state: "signed-in" }), { policy: {}, source: "none", managed: false });
    await v.press("Allow all sources");
    expect(v.signIns()).toEqual([{ open: false, connect: true }, { open: false, connect: true }]);
    act(() => v.r.unmount());
  });

  it("follows a policy that goes away while open: the user's own id is back in the field", async () => {
    const v = await mount(<MicrosoftPanel />, "microsoft.status", ms({ clientId: GUID, tenant: "contoso.com", managed: { clientId: true, tenant: true } }), company);
    await v.policyNow(ms({ clientId: OWN, signInAgain: true }), { policy: {}, source: "none", managed: false });
    expect(v.inputs()).toEqual([OWN, "organizations"]);
    expect(v.text()).toContain("your earlier sign-in is not used. Sign in again.");
    await v.press("Connect");
    expect(v.changes()).toEqual(["microsoft.signIn"]);
    act(() => v.r.unmount());
  });

  it("without `managed` (no policy, or an older Core) both are typed as before", async () => {
    const v = await mount(<MicrosoftPanel />, "microsoft.status", ms({ state: "no-client" }), { policy: {}, source: "none", managed: false });
    expect(v.inputs()).toEqual(["", "organizations"]);
    expect(v.text()).not.toContain("Your organization");
    act(() => v.r.unmount());
  });
});

describe("Autodesk Docs with an id from the IT policy", () => {
  it("Sign in starts at once, without the popup; Edit shows the id and only the port to change", async () => {
    const v = await mount(<AutodeskRow />, "aps.status", aps({ clientId: "company-app", managed: true }), company);
    expect(v.text()).toContain("Your organization set the APS app");
    await v.press("Edit");
    expect(v.inputs()).toEqual(["47390"]);
    expect(v.text()).toContain("company-app");
    await v.press("Cancel");
    await v.press("Sign in");
    expect(v.changes()).toEqual(["aps.signIn"]);
    act(() => v.r.unmount());
  });

  it("says to sign in again when the app changed", async () => {
    const v = await mount(<AutodeskRow />, "aps.status", aps({ clientId: "company-app", managed: true, signInAgain: true }), company);
    expect(v.text()).toContain("your earlier sign-in is not used. Sign in again.");
    act(() => v.r.unmount());
  });
});
