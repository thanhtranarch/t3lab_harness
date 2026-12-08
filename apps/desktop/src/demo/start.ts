/** Starts the demo: the desktop app on recorded data (socket.ts). Loaded only with ?demo=1 in a VITE_DEMO build. */
import { setDemoSocket } from "../core/client";
import { getLang } from "../i18n";
import { demoSocket, type DemoFixture } from "./socket";
import fixture from "./fixture.json";

setDemoSocket(demoSocket(fixture as unknown as DemoFixture));

// A small fixed note, so nobody takes the sample data for a real PC.
const note = document.createElement("a");
note.className = "demo-note";
note.href = location.pathname;
note.textContent = getLang() === "vi" ? "Demo với dữ liệu mẫu, không lưu gì. Thoát" : "Demo with sample data, nothing is saved. Exit";
document.body.appendChild(note);

export { App } from "../App";
