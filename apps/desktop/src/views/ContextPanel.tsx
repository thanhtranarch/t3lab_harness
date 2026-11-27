import type { ContextSnapshot } from "@t3lab/protocol";
import { fmtTokens } from "../core/context";

/**
 * Context Inspector, light (screen 3): the blocks of the next request with their
 * estimated tokens. Opens from the context meter in the composer.
 */
export function ContextPanel({ snap, modelWindow, onClose }: { snap: ContextSnapshot | undefined; modelWindow?: number; onClose: () => void }) {
  const window = snap?.window ?? modelWindow;
  return (
    <section className="review ctx-panel" aria-label="Context">
      <div className="review-head">
        <span className="t3-label">Context</span>
        <span className="grow" />
        <button className="t3-icon-btn" title="Close" onClick={onClose}>
          <i className="codicon codicon-close" aria-hidden="true" />
        </button>
      </div>
      <p className="t3-muted hint review-note">What the next request to the model holds. Tokens are estimates (about 4 characters per token, 1000 per image); the provider counts its own way.</p>
      {!snap && <p className="t3-muted hint review-note">Loading…</p>}
      {snap && (
        <div className="ctx-body">
          <table className="t3-table">
            <thead>
              <tr>
                <th>Block</th>
                <th className="n">Tokens</th>
                {window ? <th className="n">Window</th> : null}
              </tr>
            </thead>
            <tbody>
              {snap.blocks.map((b) => (
                <tr key={`${b.kind}${b.pending ? ":pending" : ""}`} className={b.pending ? "ctx-pending" : undefined}>
                  <td>
                    {b.label}
                    {b.count !== undefined && <span className="t3-faint"> ({b.count})</span>}
                    {b.items && (
                      <ul className="ctx-items">
                        {b.items.map((i) => (
                          <li key={i.id} className="t3-faint"><span>{i.text}</span><span className="t3-data">{i.tokens}</span></li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="n">{fmtTokens(b.tokens)}</td>
                  {window ? <td className="n">{((b.tokens / window) * 100).toFixed(1)}%</td> : null}
                </tr>
              ))}
              <tr className="ctx-total">
                <td>Total</td>
                <td className="n">{fmtTokens(snap.tokens)}</td>
                {window ? <td className="n">{((snap.tokens / window) * 100).toFixed(1)}%</td> : null}
              </tr>
            </tbody>
          </table>
          <dl className="ctx-facts">
            <dt className="t3-label">Model window</dt>
            <dd className="t3-data">{window ? `${fmtTokens(window)}${snap.windowSource === "override" ? " (set in Memory)" : ""}` : "Not reported"}</dd>
            {snap.compactAt !== undefined && (
              <>
                <dt className="t3-label">Summarise at</dt>
                <dd className="t3-data">{fmtTokens(snap.compactAt)}</dd>
              </>
            )}
          </dl>
          {snap.summarisedToSeq !== undefined && <p className="t3-muted hint">Earlier messages of this chat are sent as a summary. They are still shown in the chat, greyed.</p>}
        </div>
      )}
    </section>
  );
}
