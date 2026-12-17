/** The sample hotel project of BA39, BA42 and BA43: folder, RFI log, threads, people, specs and vendors. Test data only. */
import type { ContextCandidate } from "../context.js";
import type { PersonEvidence } from "../whoToAsk.js";
import type { SpecClause, VendorProduct } from "../specs.js";

export const HOTEL_FOLDERS: ContextCandidate[] = [
  "04_MEP/L12", "04_MEP/L12/Corridor", "04_MEP/L13", "04_MEP/B2", "04_MEP/L3/Kitchen", "03_STR/L12", "03_STR/L13", "03_STR/B2", "02_ARC/L1/Lobby", "02_ARC/L12", "02_ARC/Roof", "05_FAC/Facade", "06_PODS",
].map((p) => ({ kind: "folder" as const, ref: p, title: p.split("/").pop()! }));

export const HOTEL_FILES: ContextCandidate[] = [
  ["04_MEP/L12/M-12-101 Ductwork L12.pdf", "2026-12-10"], ["04_MEP/L12/Corridor/M-12-105 Corridor ceiling services.pdf", "2026-12-11"], ["04_MEP/L13/M-13-101 Ductwork L13.pdf", "2026-12-09"],
  ["03_STR/L12/S-12-201 Beams L12 rev C.pdf", "2026-12-14"], ["02_ARC/L1/Lobby/A-01-110 Lobby ceiling.pdf", "2026-12-01"], ["04_MEP/B2/P-B2-301 Drainage B2.pdf", "2026-12-05"],
  ["04_MEP/L3/Kitchen/M-03-120 Kitchen exhaust.pdf", "2026-12-07"], ["02_ARC/Roof/A-RF-100 Roof plan.pdf", "2026-12-03"], ["05_FAC/Facade/A-FC-200 Facade mock-up.pdf", "2026-12-02"],
].map(([p, d]) => ({ kind: "file" as const, ref: p!, title: p!.split("/").pop()!, time: `${d}T00:00:00Z` }));

export const HOTEL_RFIS: ContextCandidate[] = [
  ["RFI-031", "Duct crossing beams at L12 grid C–D", "t-l12", "mep-hvac"], ["RFI-032", "Corridor ceiling height L12", "t-l12-cor", "arc"], ["RFI-033", "Sprinkler main at L13 corridor", "t-l13-cor", "mep-fp"],
  ["RFI-034", "B2 drainage falls", "b-b2", "mep-pl"], ["RFI-035", "Kitchen exhaust riser", "p-l3-kitchen", "mep-hvac"], ["RFI-036", "Lobby ceiling finish", "p-l1-lobby", "arc"],
  ["RFI-037", "Roof drain outlets", "t-rf", "mep-pl"], ["RFI-038", "Facade bracket fixing", undefined, "str"], ["RFI-039", "Core wall opening L13 grid B", "t-l13", "str"], ["RFI-040", "Bathroom pod connections", undefined, "mep-pl"],
].map(([id, title, zone, disc]) => ({ kind: "rfi" as const, ref: `rfi:${id}`, title: `${id} ${title}`, ...(zone ? { zone } : {}), ...(disc ? { discipline: disc } : {}) }));

export const HOTEL_THREADS: ContextCandidate[] = [
  { kind: "thread", ref: "sig:mail1", title: "RE: duct at L12", text: "STR rev C lowers beams at grid C–D", zone: "t-l12", time: "2026-12-14T02:00:00Z" },
  { kind: "thread", ref: "sig:mail2", title: "Lobby lights", text: "client asks for warmer lights", zone: "p-l1-lobby", time: "2026-12-12T02:00:00Z" },
  { kind: "model", ref: "sig:chg1", title: "STR rev C: beams at L12 grid C–D", zone: "t-l12", discipline: "str", time: "2026-12-14T01:00:00Z" },
];

export const HOTEL_PEOPLE: PersonEvidence[] = [
  { name: "Huy", changes: [{ zone: "t-l12", discipline: "str", text: "STR rev C beams at L12 grid C–D" }, { zone: "t-l13", discipline: "str", text: "core wall L13" }], owns: [{ discipline: "str" }] },
  { name: "Minh", owns: [{ zone: "t", discipline: "mep-hvac" }], answered: [{ text: "RFI-031 duct crossing beams", zone: "t-l12", discipline: "mep-hvac" }, { text: "RFI-035 kitchen exhaust riser", zone: "p-l3-kitchen", discipline: "mep-hvac" }] },
  { name: "Lan", owns: [{ discipline: "arc" }], answered: [{ text: "RFI-032 corridor ceiling height", zone: "t-l12-cor", discipline: "arc" }, { text: "RFI-036 lobby ceiling finish", zone: "p-l1-lobby", discipline: "arc" }] },
  { name: "Thảo", owns: [{ discipline: "mep-fp" }], answered: [{ text: "RFI-033 sprinkler main corridor", zone: "t-l13-cor", discipline: "mep-fp" }] },
  { name: "Đức", owns: [{ discipline: "mep-pl" }], answered: [{ text: "RFI-034 drainage falls", zone: "b-b2", discipline: "mep-pl" }, { text: "RFI-037 roof drain outlets", zone: "t-rf", discipline: "mep-pl" }] },
  { name: "Façade Co (consultant)", external: true, answered: [{ text: "RFI-038 facade bracket fixing", discipline: "str" }] },
];

export const HOTEL_SPECS: SpecClause[] = [
  { section: "23 33 13", clause: "2.3", title: "Fire dampers", text: "2 h rating, UL 555, curtain type, sizes to 1200x1200", ref: "01_SPEC/23 33 13 Duct accessories.md" },
  { section: "23 33 13", clause: "2.4", title: "Smoke dampers", text: "UL 555S, 24 V actuator", ref: "01_SPEC/23 33 13 Duct accessories.md" },
  { section: "23 81 29", clause: "2.1", title: "VRF systems", text: "heat recovery VRF, R32", ref: "01_SPEC/23 81 29 VRF.md" },
  { section: "23 82 19", clause: "2.2", title: "Fan coil units", text: "FCU ducted, 3.5 kW to 7 kW, EC motor", ref: "01_SPEC/23 82 19 Fan coil units.md" },
  { section: "21 13 13", clause: "2.5", title: "Sprinklers", text: "quick response pendent sprinkler, K80", ref: "01_SPEC/21 13 13 Sprinklers.md" },
  { section: "08 71 00", clause: "2.1", title: "Fire doors", text: "EI 60 door sets with closers", ref: "01_SPEC/08 71 00 Door hardware.md" },
  { section: "23 37 13", clause: "2.1", title: "Grilles and diffusers", text: "aluminium linear diffuser", ref: "01_SPEC/23 37 13 Diffusers.md" },
  { section: "22 11 23", clause: "2.1", title: "Domestic water pumps", text: "booster pump set, duty and standby", ref: "01_SPEC/22 11 23 Pumps.md" },
  { section: "26 05 36", clause: "2.1", title: "Cable trays", text: "hot dip galvanised cable tray", ref: "01_SPEC/26 05 36 Cable trays.md" },
  { section: "09 21 16", clause: "2.2", title: "Gypsum board ceilings", text: "ceiling board 12.5 mm moisture resistant", ref: "01_SPEC/09 21 16 Gypsum board.md" },
];

export const HOTEL_VENDORS: VendorProduct[] = [
  { vendor: "Ruskin", product: "fire damper", model: "IBD2", props: { rating: "2 h", standard: "UL 555" }, approved: true, datasheet: "07_SUBMITTALS/Ruskin IBD2.pdf" },
  { vendor: "Cheapco", product: "fire damper", model: "FD-1", props: { rating: "1 h" }, approved: false },
  { vendor: "Belimo", product: "smoke damper", model: "FSNF", props: { power: "24 V", standard: "UL 555S", price: "USD 120" }, approved: true },
  { vendor: "Daikin", product: "vrf", model: "VRV 5", props: { refrigerant: "R32" }, approved: true },
  { vendor: "Daikin", product: "fcu", model: "FXSQ-A", props: { capacity: "3.5 kW", power: "220 V" }, approved: true },
  { vendor: "Tyco", product: "sprinkler", model: "TY-FRB", props: { k: "K80" }, approved: true },
];
