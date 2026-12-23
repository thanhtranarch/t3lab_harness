/** Opens Connections → AI services at one account's row: the providers panel reads this when it shows. */
const FOCUS_KEY = "t3.providerFocus";
export const PROVIDER_FOCUS_EVENT = "t3:provider-focus";

export function requestProviderFocus(id: string): void {
  try {
    sessionStorage.setItem(FOCUS_KEY, id);
  } catch {
    // Private mode: the event below still reaches a panel that is already mounted.
  }
  window.dispatchEvent(new CustomEvent(PROVIDER_FOCUS_EVENT, { detail: id }));
}

/** The account asked for, if any; it stays asked for until clearProviderFocus (its row has opened). */
export function peekProviderFocus(): string | undefined {
  try {
    return sessionStorage.getItem(FOCUS_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

export function clearProviderFocus(): void {
  try {
    sessionStorage.removeItem(FOCUS_KEY);
  } catch {
    // Nothing kept.
  }
}
