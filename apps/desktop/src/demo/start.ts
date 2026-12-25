/** Starts the demo: the desktop app on recorded data (socket.ts). Loaded only at /demo (or ?demo=1) in a VITE_DEMO build. */
import { setDemoFiles, setDemoSocket } from "../core/client";
import { getLang } from "../i18n";
import { demoSocket, type DemoFixture } from "./socket";
import fixture from "./fixture.json";
import { withTodayDemo } from "./today";
import { withUsageDemo } from "./usage";
import { withRolesDemo } from "./roles";

// Today's sample cards (BA08) are written in today.ts, beside the recorded fixture.
setDemoSocket(demoSocket(withRolesDemo(withUsageDemo(withTodayDemo(fixture as unknown as DemoFixture)))));
// The sample drawing set the recorded project lists, so its sheets open in the viewer.
setDemoFiles("/demo-files/");

// A small fixed note, so nobody takes the sample data for a real PC, with a clear way back to the product site.
const vi = getLang() === "vi";
const note = document.createElement("div");
note.className = "demo-note";
note.setAttribute("role", "note");
const text = document.createElement("span");
text.textContent = vi ? "Demo với dữ liệu mẫu, không lưu gì." : "Demo with sample data, nothing is saved.";
const back = document.createElement("a");
back.className = "demo-back";
back.href = "/"; // the product site
back.textContent = vi ? "← Về trang chủ" : "← Back to site";
note.append(text, back);
document.body.appendChild(note);

export { App } from "../App";
