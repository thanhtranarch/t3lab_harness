import { Suspense, lazy, useEffect, useState } from "react";
import { shellSetup } from "../core/shell";

const Dialog = lazy(() => import("./SetupCheck").then((m) => ({ default: m.SetupCheckDialog })));

/** Opens "Check set-up" when the tray item asks for it (src-tauri/src/setup_check.rs). */
export function SetupCheckHost() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const shell = shellSetup();
    if (!shell) return;
    const take = () => void shell.takeAsked().then((asked) => asked && setOpen(true), () => {});
    take();
    return shell.onAsked(take);
  }, []);
  return open ? <Suspense fallback={null}><Dialog onClose={() => setOpen(false)} /></Suspense> : null;
}
