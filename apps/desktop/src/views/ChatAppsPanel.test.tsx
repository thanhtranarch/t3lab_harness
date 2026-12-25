import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppStateContext, type AppState } from "../core/appState";
import type { CoreClient } from "../core/client";
import { focusTodayAdd, onTodayAdd, peekTodayAdd } from "../core/todayFocus";
import { CoreContext } from "../core/useCore";
import { ChatAppsPanel } from "./ChatAppsPanel";
import { QuickAdd } from "./TodayBasics";

const panel = (projectId: string) =>
  renderToStaticMarkup(
    <CoreContext.Provider value={{} as CoreClient}>
      <AppStateContext.Provider value={{ projectId } as AppState}>
        <ChatAppsPanel />
      </AppStateContext.Provider>
    </CoreContext.Provider>,
  );

describe("Connections: WhatsApp and Zalo rows (CN10)", () => {
  it("each row states the limit and offers paste and share; only WhatsApp has import and wa.me", () => {
    const html = panel("p1");
    expect(html.match(/No official [^<]*API for personal accounts/g)).toHaveLength(2);
    expect(html.match(/>Paste</g)).toHaveLength(2);
    expect(html.match(/Share from phone \(Android\)/g)).toHaveLength(2);
    expect(html.match(/accept="\.txt,text\/plain"/g)).toHaveLength(1);
    // No message yet: the wa.me button waits.
    expect(html).toContain('disabled="">Open in WhatsApp');
    expect(html).not.toContain("wa.me");
  });

  it("asks for a project before a chat export can be imported", () => {
    expect(panel("")).not.toContain('accept=".txt');
  });

  it("Paste hands quick add its source, until quick add takes it", () => {
    focusTodayAdd("zalo-shared");
    expect(renderToStaticMarkup(<QuickAdd onAdd={async () => {}} />)).toContain('value="zalo-shared" selected=""');
    const off = onTodayAdd(() => {});
    expect(peekTodayAdd()).toBeUndefined();
    off();
  });
});
