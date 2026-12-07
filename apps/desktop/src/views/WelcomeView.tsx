import type { AgentDescriptor, CliPathStatus, HostAddinStatus, PairingCode, ProjectDiscovery, ProviderAccount, RemoteStatus } from "@t3lab/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAppState } from "../core/appState";
import { usePolicy } from "../core/policy";
import { useCore } from "../core/useCore";
import { useViewActive, useViewShown } from "../core/viewActive";
import { useT } from "../i18n";
import { AgentInstallDialog } from "./AgentInstallDialog";
import { requestAgentFocus } from "./agentGroups";
import { AgentsRow, BimRow, CliRow, DiscoveryList, PhoneSteps, Row, ScanLine, WelcomeFooter, WelcomeHead, addFolders, canStart, needsNotice, startsChecked, type FolderState, type SignInState } from "./WelcomeParts";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Connections and Settings open on a section through the hash, as the links inside Settings do. */
function openSection(setView: (v: "connections" | "settings") => void, view: "connections" | "settings", section: string) {
  location.hash = section;
  setView(view);
}

function ProjectsRow() {
  const t = useT();
  const core = useCore();
  const { refreshProjects, openProjectDialog } = useAppState();
  const [discovery, setDiscovery] = useState<ProjectDiscovery>();
  const [folders, setFolders] = useState<Record<string, FolderState>>({});
  const [busy, setBusy] = useState<"find" | "add">();
  const [error, setError] = useState<string>();

  const find = async () => {
    setBusy("find");
    setError(undefined);
    try {
      const d = await core.call("project.discover", {});
      setDiscovery(d);
      setFolders(Object.fromEntries(d.projects.map((p) => [p.folder, { checked: startsChecked(p) }])));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(undefined);
    }
  };

  const chosen = (discovery?.projects ?? []).filter((p) => folders[p.folder]?.checked);
  const add = async () => {
    setBusy("add");
    setError(undefined);
    await addFolders(core, chosen, (folder, state) => setFolders((f) => ({ ...f, [folder]: state })));
    await refreshProjects().catch(() => {});
    setBusy(undefined);
  };
  const toggle = (folder: string) => setFolders((f) => ({ ...f, [folder]: { ...f[folder], checked: !f[folder]?.checked } }));

  return (
    <Row label={t("welcome.projects")} id="projects">
      <p className="welcome-title">{t("welcome.projectsTitle")}</p>
      <p className="t3-muted welcome-text">{t("welcome.projectsText")}</p>
      <div className="welcome-actions">
        <button type="button" className="t3-btn t3-btn--sm" disabled={busy !== undefined} onClick={() => void find()}>
          {busy === "find" ? t("welcome.finding") : discovery ? t("welcome.findAgain") : t("welcome.find")}
        </button>
        <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => openProjectDialog({ mode: "new" })}>{t("welcome.chooseFolder")}</button>
      </div>
      {error && <p className="hint err" role="alert">{error}</p>}
      {discovery && (
        <>
          {discovery.projects.length === 0 ? <p className="t3-muted">{t("welcome.foundNone")}</p> : (
            <>
              <DiscoveryList items={discovery.projects} state={folders} onToggle={toggle} />
              <div className="welcome-actions">
                <button type="button" className="t3-btn t3-btn--sm" disabled={busy !== undefined || chosen.length === 0} onClick={() => void add()}>
                  {busy === "add" ? t("welcome.adding") : t("welcome.addN", { count: chosen.length })}
                </button>
              </div>
            </>
          )}
          <ScanLine discovery={discovery} />
        </>
      )}
    </Row>
  );
}

/** The `t3lab` CLI on PATH, and Add to PATH for the current user (Windows, no admin). */
function CliPathRow() {
  const core = useCore();
  const policy = usePolicy();
  const [status, setStatus] = useState<CliPathStatus>();
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);
  const [error, setError] = useState<string>();
  const load = useCallback(() => void core.call("cli.pathStatus", {}).then(setStatus, () => {}), [core]);
  useEffect(load, [load]);
  // Back from Settings (a policy or CLI change): read it again.
  useViewShown(load);
  const add = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setStatus(await core.call("cli.addToPath", {}));
      setAdded(true);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return <CliRow status={status} policy={policy} busy={busy} added={added} {...(error ? { error } : {})} onAdd={() => void add()} />;
}

function PhoneRow() {
  const t = useT();
  const core = useCore();
  const active = useViewActive();
  const { setView } = useAppState();
  const policy = usePolicy();
  const remoteOff = policy?.policy.remoteClients === "off";
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<RemoteStatus>();
  const [pairing, setPairing] = useState<PairingCode>();
  const [pairedName, setPairedName] = useState<string>();
  const [error, setError] = useState<string>();
  const [now, setNow] = useState(Date.now());
  /** The devices that were paired before the code was shown: a new one is the phone. */
  const before = useRef<string[]>([]);
  const live = useRef<PairingCode>();
  live.current = pairing;

  const loadStatus = useCallback(() => void core.call("remote.status", {}).then(setStatus, () => {}), [core]);
  useEffect(() => {
    if (open) loadStatus();
  }, [open, loadStatus]);
  // Coming back from Settings → Devices: the routes may have changed.
  useViewShown(() => open && loadStatus());

  // While a code shows: count down, and watch for the new device every 2 s.
  useEffect(() => {
    if (!pairing || !active) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => {
      void core.call("devices.list", {}).then((list) => {
        const d = list.find((x) => !before.current.includes(x.id));
        if (!d) return;
        setPairedName(d.name);
        setPairing(undefined);
      }, () => {});
    }, 2000);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [pairing, active, core]);
  useEffect(() => {
    if (pairing && Date.parse(pairing.expiresAt) <= now) setPairing(undefined);
  }, [pairing, now]);
  // A code that is still on screen when the page goes is cancelled.
  useEffect(() => () => {
    if (live.current) void core.call("devices.pairCancel", {}).catch(() => {});
  }, [core]);

  const showCode = async () => {
    setError(undefined);
    setPairedName(undefined);
    try {
      before.current = (await core.call("devices.list", {})).map((d) => d.id);
      const p = await core.call("devices.pairStart", {});
      setNow(Date.now());
      setPairing(p);
    } catch (e) {
      setError(message(e));
    }
  };
  const hideCode = () => {
    setPairing(undefined);
    void core.call("devices.pairCancel", {}).catch(() => {});
  };
  const left = pairing ? Math.max(0, Math.round((Date.parse(pairing.expiresAt) - now) / 1000)) : 0;

  return (
    <Row label={t("welcome.phone")} id="phone">
      <div className="welcome-line">
        <span className="welcome-name">{t("welcome.phoneTitle")}</span>
        <button type="button" className="t3-btn t3-btn--sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? t("welcome.hide") : t("welcome.setUp")}<i className={`codicon codicon-chevron-${open ? "up" : "down"}`} aria-hidden="true" />
        </button>
      </div>
      {open && (
        <PhoneSteps status={status} policy={policy} remoteOff={remoteOff} {...(pairing ? { pairing } : {})} left={left} {...(pairedName ? { pairedName } : {})} {...(error ? { error } : {})}
          onShowCode={() => void showCode()} onHideCode={hideCode} onOpenDevices={() => openSection(setView, "settings", "devices")} />
      )}
    </Row>
  );
}

/**
 * The welcome screen (first run), one page in the main tile: agents, BIM programs, projects and
 * the phone, as rows of a settings form. Start (or "Start without an agent") ends it.
 */
export function WelcomeView({ onDone }: { onDone: () => void }) {
  const t = useT();
  const core = useCore();
  const { setView } = useAppState();
  const [agents, setAgents] = useState<AgentDescriptor[]>();
  const [accounts, setAccounts] = useState<ProviderAccount[]>();
  const [hostName, setHostName] = useState<string>();
  const [hosts, setHosts] = useState<HostAddinStatus[]>();
  const [expanded, setExpanded] = useState(false);
  const [asking, setAsking] = useState<string>();
  const [busyId, setBusyId] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [installing, setInstalling] = useState<{ agents: AgentDescriptor[]; all: boolean }>();
  const [signIns, setSignIns] = useState<Record<string, SignInState>>({});

  const load = useCallback(() => {
    void core.call("agents.list", {}).then(setAgents, () => setAgents((a) => a ?? []));
    void core.call("providers.list", {}).then(setAccounts, () => setAccounts((a) => a ?? []));
    // Installed and pinned versions are enough here: no calls to running windows.
    void core.call("hostAddins.status", { probe: false }).then(setHosts, () => {});
  }, [core]);
  useEffect(load, [load]);
  useEffect(() => void core.call("core.info", {}).then((i) => setHostName(i.hostName), () => {}), [core]);
  // Back from Models or Connections: what was set up there shows at once.
  useViewShown(load);

  const replace = (a: AgentDescriptor) => setAgents((xs) => xs?.map((x) => (x.id === a.id ? a : x)));
  const setError = (id: string, text: string | undefined) => setErrors((e) => {
    const { [id]: _drop, ...rest } = e;
    return text ? { ...rest, [id]: text } : rest;
  });
  const turnOn = (a: AgentDescriptor) => {
    setError(a.id, undefined);
    // A notice or a warning is read first, every time: its own button is the acceptance.
    if (needsNotice(a)) return setAsking(a.id);
    setBusyId(a.id);
    core.call("agents.setEnabled", { id: a.id, enabled: true }).then(replace, (e: unknown) => setError(a.id, message(e))).finally(() => setBusyId(undefined));
  };
  // Opens the vendor's own sign-in page in the system browser. Nothing comes back but whether it opened.
  const openSignIn = (a: AgentDescriptor) => {
    core.call("agents.openSignIn", { id: a.id }).then(
      (r) => setSignIns((s) => ({ ...s, [a.id]: { opened: r.opened, url: r.url } })),
      (e: unknown) => setSignIns((s) => ({ ...s, [a.id]: { error: message(e) } })),
    );
  };
  const openAgents = (id?: string) => {
    if (id) requestAgentFocus(id);
    openSection(setView, "connections", "agents");
  };

  const native = agents?.find((a) => a.id === "native");
  const ready = canStart(!!accounts?.length, agents ?? []);
  const finish = async () => {
    // If saving fails the screen still closes; it shows again at the next start.
    await core.call("ui.setSettings", { settings: { welcomeDone: true } }).catch(() => {});
    onDone();
  };

  return (
    <main className="main-span t3-tile scroll-view welcome" aria-label={t("welcome.title")}>
      <div className="welcome-page">
        <WelcomeHead {...(hostName ? { hostName } : {})} />

        <AgentsRow {...(native ? { native } : {})} accounts={accounts} agents={agents} expanded={expanded} onExpand={() => setExpanded((x) => !x)}
          {...(asking ? { asking } : {})} {...(busyId ? { busyId } : {})} errors={errors} signIns={signIns}
          onAddModel={() => setView("models")} onDetails={openAgents} onTurnOn={turnOn}
          onTurnedOn={(a) => { replace(a); setAsking(undefined); }} onCancelAsk={() => setAsking(undefined)}
          onInstall={(a) => setInstalling({ agents: [a], all: false })} onInstallAll={(list) => setInstalling({ agents: list, all: true })}
          onSetUp={openAgents} onSignIn={openSignIn} onAddCommand={() => openAgents()} />
        <BimRow hosts={hosts} onSetUp={() => openSection(setView, "connections", "addins")} />
        <CliPathRow />
        <ProjectsRow />
        <PhoneRow />
      </div>

      <WelcomeFooter ready={ready} onStart={() => void finish()} onSkip={() => void finish()} />

      {installing && (
        <AgentInstallDialog agents={installing.agents} stopOnError={installing.all} onClose={() => setInstalling(undefined)} onInstalled={replace} />
      )}
    </main>
  );
}
