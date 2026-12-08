/**
 * The Grid view (roadmap/n-agent-teams-plan.md NP.2.9): 2, 4 or 6 chats side by side, each pane
 * the phone's chat pane with its own composer. One pane has the keys (Ctrl + 1 to 6, Ctrl + Alt +
 * arrows). The layout is kept per project in the browser (core/gridState.ts). A rail view like the
 * others: it stays mounted when hidden and runs no timer then.
 */
import type { Conversation } from "@t3lab/protocol";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useAppState } from "../core/appState";
import { GRID_SIZES, acceptsTyping, gridCols, gridKey, gridReducer, loadGrid, saveGrid, type GridAction, type GridSize, type GridState } from "../core/gridState";
import { useActiveInterval, useViewActive } from "../core/viewActive";
import { useCore } from "../core/useCore";
import { useT } from "../i18n";
import { EmptyPane, GridPane } from "./GridPane";
import { Segmented } from "./Segmented";
import { ViewBody, ViewHeader, ViewShell } from "./ViewShell";

/** How often the chat list is read again while the view shows (a chat deleted elsewhere turns its pane into "gone"). */
const REFRESH_MS = 20_000;

export interface GridBoardProps {
  state: GridState;
  /** The width of the board in px: it decides the columns and whether one pane shows. */
  width: number;
  /** The project's chats by id; undefined until the list has answered. */
  chats: ReadonlyMap<string, Conversation> | undefined;
  dispatch: (a: GridAction) => void;
  /** Open the picker for pane `index` (the first empty one when undefined). */
  pick: (index: number) => void;
  openInChat: (id: string) => void;
}

/** The panes in their columns (and the switcher when only one shows). Pure props: the tests render it without a Core. */
export function GridBoard({ state, width, chats, dispatch, pick, openInChat }: GridBoardProps) {
  const t = useT();
  const cols = gridCols(state.size, width);
  const one = cols === 1;
  return (
    <div className="gv-board" data-size={state.size} data-cols={cols} style={{ ["--gv-cols" as string]: cols }}>
      {one && (
        <div className="gv-switch" role="group" aria-label={t("grid.paneSwitcher")}>
          {state.panes.map((id, i) => (
            <button key={i} type="button" className="gv-chip" aria-pressed={state.focus === i} title={id ? chats?.get(id)?.title : t("grid.emptyPane")} onClick={() => dispatch({ type: "focus", index: i })}>
              <span className="t3-data">{i + 1}</span>
              <span className="gv-chip-name">{id ? chats?.get(id)?.title || t("grid.untitled") : t("grid.emptyPane")}</span>
            </button>
          ))}
        </div>
      )}
      <div className="gv-panes">
        {state.panes.map((id, i) => {
          const hidden = one && state.focus !== i;
          const focused = state.focus === i;
          return id === null ? (
            <EmptyPane key={`empty-${i}`} index={i} focused={focused} hidden={hidden} onFocus={() => dispatch({ type: "focus", index: i })} onPick={() => pick(i)} />
          ) : (
            <GridPane
              key={`${i}`}
              index={i}
              chatId={id}
              conversation={chats?.get(id)}
              gone={chats !== undefined && !chats.has(id)}
              focused={focused}
              hidden={hidden}
              onFocus={() => dispatch({ type: "focus", index: i })}
              onChange={() => pick(i)}
              onClose={() => dispatch({ type: "close", index: i })}
              onReplace={(next) => dispatch({ type: "replace", index: i, id: next })}
              onOpenInChat={() => openInChat(id)}
            />
          );
        })}
      </div>
    </div>
  );
}

/** The list of the project's chats to pick from, with a search. */
export function ChatPicker({ chats, state, target, onPick, onClose }: { chats: readonly Conversation[]; state: GridState; target: number | undefined; onPick: (id: string) => void; onClose: () => void }) {
  const t = useT();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  // "Add chat" lists the chats that are not open yet; "Change" every other chat, the open ones marked.
  const rows = chats.filter((c) => (target === undefined ? !state.panes.includes(c.id) : c.id !== state.panes[target]) && (!q || c.title.toLowerCase().includes(q)));
  const none = target === undefined && chats.length > 0 && chats.every((c) => state.panes.includes(c.id)) ? t("grid.allOpen") : chats.length === 0 ? t("grid.noChats") : t("grid.noMatch");
  return (
    <div className="gv-picker-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="gv-picker" role="dialog" aria-label={t("grid.pickerTitle")}>
        <input autoFocus type="text" className="t3-input" aria-label={t("grid.search")} placeholder={t("grid.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
        <ul className="gv-picker-list">
          {rows.map((c) => {
            const at = state.panes.indexOf(c.id);
            return (
              <li key={c.id}>
                <button type="button" className="cmenu-row gv-pick" onClick={() => onPick(c.id)}>
                  <span className="gv-pick-title">{c.title || t("grid.untitled")}</span>
                  {at >= 0 && <span className="t3-muted">{t("grid.inPane", { n: at + 1 })}</span>}
                </button>
              </li>
            );
          })}
          {!rows.length && <li className="cmenu-empty t3-muted">{none}</li>}
        </ul>
      </div>
    </div>
  );
}

/** The width of an element, kept up to date; a wide guess before it is measured (and on the server). */
function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(1200);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => el.clientWidth && setWidth(el.clientWidth);
    measure();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

function GridInner({ projectId }: { projectId: string }) {
  const t = useT();
  const core = useCore();
  const app = useAppState();
  const active = useViewActive();
  const [state, dispatch] = useReducer(gridReducer, projectId, (id) => loadGrid(id));
  const [chats, setChats] = useState<Conversation[]>();
  /** The picker is open for this pane (`undefined` index: Add chat). */
  const [picker, setPicker] = useState<{ index: number | undefined }>();
  const [caret, setCaret] = useState<{ index: number; tick: number }>();
  const board = useRef<HTMLDivElement>(null);
  const width = useWidth(board);

  useEffect(() => saveGrid(projectId, state), [projectId, state]);

  const reload = useCallback(() => {
    core.call("conversation.list", { projectId }).then(setChats, () => {});
  }, [core, projectId]);
  useEffect(reload, [reload]);
  useActiveInterval(reload, REFRESH_MS, true);

  // "Open in grid": the chats the app asked for take the panes.
  const { gridRequest, clearGridRequest } = app;
  useEffect(() => {
    if (!gridRequest) return;
    dispatch({ type: "open", ids: gridRequest.ids });
    clearGridRequest();
    reload();
  }, [gridRequest, clearGridRequest, reload]);

  const byId = useMemo(() => (chats ? new Map(chats.map((c) => [c.id, c])) : undefined), [chats]);
  const cols = gridCols(state.size, width);

  // Ctrl + 1 to 6 and Ctrl + Alt + arrows, only while the view shows.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const k = gridKey(e, state, cols);
      if (!k) return;
      e.preventDefault();
      dispatch({ type: "focus", index: k.index });
      // A narrow window shows the focused pane only: the caret goes in once it has rendered.
      if (k.composer) setCaret({ index: k.index, tick: Date.now() });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, state, cols]);
  useEffect(() => {
    if (!caret) return;
    board.current?.querySelector<HTMLElement>(`[data-pane="${caret.index}"] textarea`)?.focus();
  }, [caret]);
  // The focused pane keeps the keys: when the focus moved by key, the old pane's field lets go.
  useEffect(() => {
    const el = document.activeElement as HTMLElement | null;
    const pane = el?.closest?.("[data-pane]");
    if (pane && board.current?.contains(pane) && !acceptsTyping(state, Number(pane.getAttribute("data-pane")))) el?.blur();
  }, [state]);

  const pick = useCallback((index: number) => setPicker({ index }), []);
  const picked = (id: string) => {
    const target = picker?.index;
    dispatch(target === undefined ? { type: "put", id } : { type: "replace", index: target, id });
    setPicker(undefined);
  };
  const sizeLabel = (n: GridSize) => t("grid.sizeOption", { count: n });

  return (
    <ViewShell view="grid" label={t("grid.title")} fill>
      <ViewHeader
        title={t("grid.title")}
        lead={t("grid.lead")}
        actions={
          <>
            <Segmented label={t("grid.size")}>
              {GRID_SIZES.map((n) => (
                <button key={n} type="button" aria-pressed={state.size === n} title={sizeLabel(n)} onClick={() => dispatch({ type: "size", size: n })}>
                  <span className="t3-data">{n}</span><span className="sr-only"> {sizeLabel(n)}</span>
                </button>
              ))}
            </Segmented>
            <button type="button" className="t3-btn t3-btn--sm" disabled={!!chats && chats.every((c) => state.panes.includes(c.id))} onClick={() => setPicker({ index: undefined })}>
              <i className="codicon codicon-add" aria-hidden="true" /> {t("grid.addChat")}
            </button>
          </>
        }
      />
      <ViewBody className="gv-body">
        <div ref={board} className="gv">
          <GridBoard state={state} width={width} chats={byId} dispatch={dispatch} pick={pick} openInChat={(id) => app.openChatAt(id)} />
        </div>
        {picker && <ChatPicker chats={chats ?? []} state={state} target={picker.index} onPick={picked} onClose={() => setPicker(undefined)} />}
      </ViewBody>
    </ViewShell>
  );
}

/** The grid of the current project; another project has its own layout. */
export function GridView() {
  const { projectId } = useAppState();
  return <GridInner key={projectId} projectId={projectId} />;
}
