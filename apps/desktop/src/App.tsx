import { useMemo, useState } from "react";
import { CoreContext, OpenChatContext, useCoreConnection } from "./core/useCore";
import { ApprovalsDock } from "./views/ApprovalsDock";
import { ChatView } from "./views/ChatView";
import { ConnectionsView } from "./views/ConnectionsView";
import { Placeholder } from "./views/Placeholder";
import { SettingsView } from "./views/SettingsView";

type View = "chat" | "drawings" | "knowledge" | "agents" | "connections" | "settings";

const RAIL: { id: View; icon: string; label: string }[] = [
  { id: "chat", icon: "comment-discussion", label: "Chat" },
  { id: "drawings", icon: "layers", label: "Drawings and model" },
  { id: "knowledge", icon: "library", label: "Knowledge" },
  { id: "agents", icon: "extensions", label: "Agents and skills" },
  { id: "connections", icon: "plug", label: "Connections" },
];

export function App() {
  const { client, state, error } = useCoreConnection();
  const [view, setView] = useState<View>("chat");
  const [openChat, setOpenChat] = useState<string>();
  const openChatCtx = useMemo(() => [openChat, setOpenChat] as [string | undefined, (id: string | undefined) => void], [openChat]);

  return (
    <div className="app">
      <header className="titlebar">
        <div className="brand">
          <svg className="mark" viewBox="0 0 28 28" aria-hidden="true">
            <path d="M14 3l10 5.8v11.4L14 26 4 20.2V8.8z" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="M4 8.8L14 14.6 24 8.8M14 14.6V26" fill="none" stroke="currentColor" strokeWidth="1.4" opacity=".55" />
            <circle cx="14" cy="14.6" r="2.2" fill="var(--t3-data-1)" />
          </svg>
          <span className="brand-name">T3Lab Harness</span>
        </div>
        <span className={`t3-status ${state === "open" ? "t3-status--ok" : state === "connecting" ? "t3-status--warn" : "t3-status--err"}`}>
          {error ? `Core not found: ${error}` : state === "open" ? "Core connected" : state === "connecting" ? "Connecting to the Core" : "Core disconnected, retrying"}
        </span>
      </header>

      <nav className="rail" aria-label="Views">
        {RAIL.map((r) => (
          <button key={r.id} className="rail-btn" aria-current={view === r.id} title={r.label} onClick={() => setView(r.id)}>
            <i className={`codicon codicon-${r.icon}`} aria-hidden="true" />
            <span className="sr-only">{r.label}</span>
          </button>
        ))}
        <span className="grow" />
        <button className="rail-btn" aria-current={view === "settings"} title="Settings" onClick={() => setView("settings")}>
          <i className="codicon codicon-settings-gear" aria-hidden="true" />
          <span className="sr-only">Settings</span>
        </button>
      </nav>

      <CoreContext.Provider value={client}>
      <OpenChatContext.Provider value={openChatCtx}>
        {client ? (
          <>
            {view === "chat" && <ChatView />}
            {view === "connections" && <ConnectionsView />}
            {view === "settings" && <SettingsView />}
            {view === "drawings" && <Placeholder title="Drawings and model" text="The PDF sheet with the live Revit model in one viewport. It arrives with the Revit bridge in the next MVP step." />}
            {view === "knowledge" && <Placeholder title="Knowledge" text="Upload PDFs and search them with citations. It arrives after the chat and providers are stable." />}
            {view === "agents" && <Placeholder title="Agents and skills" text="Agents, skills, commands and plugins. The design is in docs/plugins-and-addins.md." />}
            <ApprovalsDock />
          </>
        ) : (
          <main className="main-span t3-tile empty">{error ? `Could not find the Core: ${error}` : "Starting…"}</main>
        )}
      </OpenChatContext.Provider>
      </CoreContext.Provider>
    </div>
  );
}
