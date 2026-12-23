import type { AgentDescriptor, CliPathStatus, HostAddinId, HostAddinStatus, McpCatalogItem, ProjectDiscovery, ProviderAccount } from "@t3lab/protocol";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useAppState } from "../core/appState";
import { usePolicy } from "../core/policy";
import { useCore } from "../core/useCore";
import { ViewActiveContext, useViewActive, useViewShown, useWindowShown } from "../core/viewActive";
import { useT } from "../i18n";
import { AgentInstallDialog } from "./AgentInstallDialog";
import { AiWayPanel } from "./AiWayPanel";
import { requestAgentFocus } from "./agentGroups";
import { requestProviderFocus } from "./providerFocus";
import { AgentsRow, AiWays, CliRow, DesignAppList, DiscoveryList, ScanLine, SetupNav, StartIdeas, StepFooter, addFolders, canStart, externalOn, needsNotice, startsChecked, type AiWay, type FolderState, type SignInState } from "./WelcomeParts";
import { connectPlan, designAppLines, firstOpenStep, nextStep, prevStep, readyApps, setupIdeas, type SetupStep, type StepsDone } from "./setupSteps";
import { SetupEverything } from "./SetupEverything";
import { LocalModelChoice } from "./LocalModelSettings";
import { ViewBody, ViewFrame, ViewHeader, ViewMain } from "./ViewShell";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Connections and Settings open on a section through the hash, as the links inside Settings do. */
function openSection(setView: (v: "connections" | "settings") => void, view: "connections" | "settings", section: string) {
  location.hash = section;
  setView(view);
}

/** Step 3, Project: the welcome page's projects row, moved as it was (find the folders in the history, or choose one). */
function ProjectsStep() {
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
    <div className="welcome-body" id="welcome-projects">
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
    </div>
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
  // Back from Settings (a policy or CLI change), or back in the window: read it again.
  useViewShown(load);
  useWindowShown(load);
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

/**
 * One step's page in the main tile. A step stays mounted once opened (a search for projects is still
 * there on return) and is hidden while another one shows. Switching to it fades it in (app.css,
 * `data-entering`, cleared when the fade ends), so coming back from another view does not fade it again.
 */
function StepPane({ step, current, seen, entering, onEntered, children }: { step: SetupStep; current: SetupStep; seen: Set<SetupStep>; entering: boolean; onEntered: () => void; children: ReactNode }) {
  const active = useViewActive();
  if (!seen.has(step)) return null;
  return (
    <div className="setup-pane" data-step={step} hidden={step !== current} data-entering={entering ? "" : undefined}
      onAnimationEnd={(e) => e.target === e.currentTarget && onEntered()}>
      <ViewActiveContext.Provider value={active && step === current}>{children}</ViewActiveContext.Provider>
    </div>
  );
}

/**
 * The first-run setup, in the usual layout of a view (the rail and the title bar stay): the four
 * steps in the sidebar (AI, Design apps, Project, Start) and the current step in the main tile.
 * Every step can be skipped. Start, a suggestion or Skip setup ends it; it shows again at the next
 * start until then, and Settings can open it again.
 */
export function WelcomeView({ onDone }: { onDone: () => void }) {
  const t = useT();
  const core = useCore();
  const { setView, projects, setDraft } = useAppState();
  const [agents, setAgents] = useState<AgentDescriptor[]>();
  const [accounts, setAccounts] = useState<ProviderAccount[]>();
  const [hostName, setHostName] = useState<string>();
  const [hosts, setHosts] = useState<HostAddinStatus[]>();
  const [catalog, setCatalog] = useState<McpCatalogItem[]>();
  /** The agents to add: open while no agent is on; decided once, then the user's. */
  const [expanded, setExpanded] = useState<boolean>();
  /** The way to a model that is open under the cards. */
  const [way, setWay] = useState<"key" | "app">();
  const [asking, setAsking] = useState<string>();
  const [busyId, setBusyId] = useState<string>();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [installing, setInstalling] = useState<{ agents: AgentDescriptor[]; all: boolean }>();
  const [signIns, setSignIns] = useState<Record<string, SignInState>>({});
  const [step, setStep] = useState<SetupStep>("ai");
  const [seen, setSeen] = useState<Set<SetupStep>>(() => new Set(["ai"]));
  /** The step that is fading in after a switch. */
  const [entering, setEntering] = useState<SetupStep>();
  /** The user picked a step: the setup no longer jumps to the first one that is not set up. */
  const moved = useRef(false);
  const [appBusy, setAppBusy] = useState<string>();
  const [appErrors, setAppErrors] = useState<Record<string, string>>({});
  const [appNotes, setAppNotes] = useState<Record<string, string>>({});

  /**
   * The add-ins as installed (from disk, at once) and, with `running`, the Revit and AutoCAD windows
   * answering now (a health call each, so only on the Design apps step). A late answer from disk
   * never hides the windows that answered.
   */
  const probes = useRef(0);
  const readHosts = useCallback((running: boolean) => {
    const asked = probes.current;
    void core.call("hostAddins.status", { probe: false }).then((h) => { if (probes.current === asked) setHosts(h); }, () => setHosts((cur) => cur ?? []));
    if (running) void core.call("hostAddins.status", {}).then((h) => { probes.current += 1; setHosts(h); }, () => {});
  }, [core]);
  const loadLists = useCallback(() => {
    void core.call("agents.list", {}).then(setAgents, () => setAgents((a) => a ?? []));
    void core.call("providers.list", {}).then(setAccounts, () => setAccounts((a) => a ?? []));
    void core.call("mcpCatalog.list", {}).then(setCatalog, () => setCatalog((c) => c ?? []));
  }, [core]);
  const load = useCallback(() => {
    loadLists();
    readHosts(false);
  }, [loadLists, readHosts]);
  useEffect(load, [load]);
  useEffect(() => {
    if (agents) setExpanded((x) => x ?? externalOn(agents).length === 0);
  }, [agents]);
  useEffect(() => void core.call("core.info", {}).then((i) => setHostName(i.hostName), () => {}), [core]);
  const probe = useCallback(() => readHosts(true), [readHosts]);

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
  // A key or a sign-in opens right here; a local model server is set up in Connections, AI services.
  const openAi = (next: AiWay) => {
    if (next !== "local") return setWay((w) => (w === next ? undefined : next));
    requestProviderFocus("ollama");
    openSection(setView, "connections", "providers");
  };
  const addKey = () => {
    setWay("key");
    document.querySelector<HTMLInputElement>(".setup-way-panel input[type=password]")?.focus();
  };
  const onAccount = (x: ProviderAccount | { removed: string }) =>
    setAccounts((list = []) => ("removed" in x ? list.filter((a) => a.id !== x.removed) : [...list.filter((a) => a.id !== x.id), x]));
  const openProviders = (kind?: string) => {
    if (kind) requestProviderFocus(kind);
    openSection(setView, "connections", kind ? "providers" : "chatgpt");
  };

  const native = agents?.find((a) => a.id === "native");
  const lines = hosts && catalog ? designAppLines(hosts, catalog) : undefined;
  const apps = readyApps(lines ?? []);
  const done: StepsDone = { ai: canStart(!!accounts?.length, agents ?? []), apps: apps.length > 0, project: projects.length > 0 };
  const loaded = !!agents && !!accounts && !!lines;

  // Back from Connections or Settings: what was set up there shows at once.
  useViewShown(() => {
    load();
    if (step === "apps") probe();
  });

  // Back in the window (something was installed or signed in outside): read it again. On Design
  // apps only the answer with the running windows, so no row drops to "Checking" meanwhile.
  useWindowShown(() => {
    loadLists();
    if (step !== "apps") return readHosts(false);
    void core.call("hostAddins.status", {}).then((h) => { probes.current += 1; setHosts(h); }, () => {});
  });

  const go = (s: SetupStep) => {
    if (s !== step) setEntering(s);
    setStep(s);
    setSeen((x) => (x.has(s) ? x : new Set([...x, s])));
    if (s === "apps") probe();
  };
  const pick = (s: SetupStep) => {
    moved.current = true;
    go(s);
  };
  // Opened again from Settings with some steps set up: start at the first one that is not.
  useEffect(() => {
    if (!loaded || moved.current) return;
    moved.current = true;
    const first = firstOpenStep(done);
    if (first !== step) go(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the first answers are in
  }, [loaded]);

  const plan = connectPlan(lines ?? []);
  /** Connect all: installs the add-ins that are missing and connects the bridges found, one after another. */
  const connectAll = async () => {
    setAppErrors({});
    setAppNotes({});
    for (const p of plan) {
      setAppBusy(p.id);
      try {
        if (p.kind === "addin") {
          const r = await core.call("hostAddins.install", { id: p.id as HostAddinId });
          setHosts((h) => h?.map((x) => (x.id === r.status.id ? r.status : x)));
          if (!r.ok) setAppErrors((e) => ({ ...e, [p.id]: t("welcome.appsInstallFailed") }));
          else if (r.restartHost) setAppNotes((n) => ({ ...n, [p.id]: t("welcome.appsRestart", { app: r.status.app }) }));
        } else {
          const item = await core.call("mcpCatalog.connect", { id: p.id });
          setCatalog((c) => c?.map((x) => (x.id === item.id ? item : x)));
          if (item.state === "error" && item.detail) setAppErrors((e) => ({ ...e, [p.id]: item.detail! }));
        }
      } catch (e) {
        setAppErrors((x) => ({ ...x, [p.id]: message(e) }));
      }
    }
    setAppBusy(undefined);
    probe();
  };

  const finish = async () => {
    // If saving fails the screen still closes; it shows again at the next start.
    await core.call("ui.setSettings", { settings: { welcomeDone: true } }).catch(() => {});
    onDone();
  };
  /** A suggestion goes into the chat's box, under anything already there; nothing is sent. */
  const startWith = (prompt: string) => {
    setDraft((d) => ({ ...d, text: [d.text.trimEnd(), prompt].filter(Boolean).join("\n\n") }));
    void finish();
  };

  const metas: Partial<Record<SetupStep, string>> = {
    ai: done.ai ? t("welcome.ready") : t("welcome.metaOptional"),
    apps: done.apps ? t("welcome.metaApps", { count: apps.length }) : t("welcome.metaAllVersions"),
    project: done.project ? t("welcome.metaProjects", { count: projects.length }) : t("welcome.metaFolder"),
  };
  const pane = (s: SetupStep) => ({ step: s, current: step, seen, entering: entering === s, onEntered: () => setEntering(undefined) });
  // One primary button per step: on Design apps it is Connect all while there is something to connect.
  const footer = (s: Exclude<SetupStep, "start">) => <StepFooter step={s} done={done[s]} primary={s !== "apps" || plan.length === 0} onBack={() => pick(prevStep(s))} onNext={() => pick(nextStep(s))} />;

  return (
    <ViewFrame view="welcome" label={t("welcome.title")} sideLabel={t("welcome.stepsLabel")}
      side={<SetupNav current={step} done={done} metas={metas} {...(hostName ? { hostName } : {})} onPick={pick} onSkipAll={() => void finish()}
        everything={<SetupEverything onFinished={() => { load(); probe(); }} />} />}>
      <ViewMain label={t("welcome.title")} className="setup">
        <StepPane {...pane("ai")}>
          <ViewHeader title={t("welcome.aiTitle")} lead={t("welcome.aiLead")} />
          <ViewBody className="setup-body">
            <LocalModelChoice onCloud={() => setWay("key")} />
            <AiWays {...(way ? { open: way } : {})} onPick={openAi} />
            {way && <AiWayPanel key={way} way={way} accounts={accounts} onAccount={onAccount} onReload={loadLists} onOpenConnections={openProviders} />}
            <AgentsRow {...(native ? { native } : {})} accounts={accounts} agents={agents} expanded={!!expanded} onExpand={() => setExpanded(!expanded)}
              {...(asking ? { asking } : {})} {...(busyId ? { busyId } : {})} errors={errors} signIns={signIns}
              onAddModel={addKey} onDetails={openAgents} onTurnOn={turnOn}
              onTurnedOn={(a) => { replace(a); setAsking(undefined); }} onCancelAsk={() => setAsking(undefined)}
              onInstall={(a) => setInstalling({ agents: [a], all: false })} onInstallAll={(list) => setInstalling({ agents: list, all: true })}
              onSetUp={openAgents} onSignIn={openSignIn} onAddCommand={() => openAgents()} />
            <CliPathRow />
            {footer("ai")}
          </ViewBody>
        </StepPane>

        <StepPane {...pane("apps")}>
          <ViewHeader title={t("welcome.appsTitle")} lead={t("welcome.appsLead")}
            actions={<button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" disabled={!!appBusy} onClick={probe}>{t("welcome.appsCheck")}</button>} />
          <ViewBody className="setup-body">
            <DesignAppList lines={lines} {...(appBusy ? { busyId: appBusy } : {})} errors={appErrors} notes={appNotes} />
            <div className="welcome-actions">
              {plan.length > 0 && (
                <button type="button" className="t3-btn t3-btn--primary" disabled={!!appBusy} title={t("welcome.appsConnectAllTitle")} onClick={() => void connectAll()}>
                  {appBusy ? t("welcome.appsConnecting") : t("welcome.appsConnectAll", { count: plan.length })}
                </button>
              )}
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => openSection(setView, "connections", "addins")}>{t("welcome.appsOpenConnections")}</button>
            </div>
            {footer("apps")}
          </ViewBody>
        </StepPane>

        <StepPane {...pane("project")}>
          <ViewHeader title={t("welcome.projectsTitle")} lead={t("welcome.projectsText")} />
          <ViewBody className="setup-body">
            <ProjectsStep />
            {footer("project")}
          </ViewBody>
        </StepPane>

        <StepPane {...pane("start")}>
          <ViewHeader title={t("welcome.startTitle")} lead={t("welcome.startLead")} />
          <ViewBody className="setup-body">
            <StartIdeas ideas={setupIdeas(apps)} onPick={startWith} />
            <p className="t3-faint hint setup-phone">
              {t("welcome.startPhone")}{" "}
              <button type="button" className="t3-btn t3-btn--sm t3-btn--ghost" onClick={() => openSection(setView, "settings", "devices")}>{t("welcome.openDevices")}</button>
            </p>
            <footer className="setup-footer">
              <button type="button" className="t3-btn" onClick={() => pick(prevStep("start"))}>{t("welcome.back")}</button>
              <span className="grow" />
              <button type="button" className="t3-btn t3-btn--primary" onClick={() => void finish()}>{t("welcome.openChat")}</button>
            </footer>
          </ViewBody>
        </StepPane>

        {installing && (
          <AgentInstallDialog agents={installing.agents} stopOnError={installing.all} onClose={() => setInstalling(undefined)} onInstalled={replace} onTurnedOn={replace} />
        )}
      </ViewMain>
    </ViewFrame>
  );
}
