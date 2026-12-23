/** What keeps the focus: a field, a dialog (an approval card is one), a menu or a list. */
const HOLDS = "input, textarea, select, [contenteditable=true], dialog, [role=dialog], [role=alertdialog], [role=menu], [role=listbox]";

/** Whether the focused element keeps it, so the message box must not take it. */
export function holdsFocus(active: Element | null | undefined): boolean {
  return !!active?.closest?.(HOLDS);
}
