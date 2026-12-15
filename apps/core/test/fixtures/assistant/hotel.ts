/**
 * A hotel project for the assistant's classifier test (roadmap/ab-bim-assistant.md BA06): the zones
 * block of its project file, its sheet naming rule, and 100 lines as they reach the assistant (mail
 * subjects, chat lines, sheet and model files, issues), in Vietnamese and English, each with the zone
 * and discipline a coordinator would give it. Written for the test; not real project data.
 *
 * `zone` / `discipline`: the expected id, null for "none" (Unsorted), or a list when two answers are
 * equally right (a clash between two disciplines).
 */
export const HOTEL_ZONES = {
  tree: [
    {
      id: "b",
      name: "Basements",
      aliases: ["tầng hầm"],
      children: [
        { id: "b-b2", name: "B2", level: "B2", aliases: ["hầm 2"] },
        { id: "b-b1", name: "B1", level: "B1", aliases: ["hầm 1"], children: [{ id: "b-b1-park", name: "Car park", aliases: ["bãi xe", "bãi đỗ xe"] }] },
      ],
    },
    {
      id: "p",
      name: "Podium",
      aliases: ["khối đế"],
      children: [
        { id: "p-l1", name: "L1", level: "L1", children: [{ id: "p-l1-lobby", name: "Lobby", aliases: ["sảnh"] }] },
        { id: "p-l2", name: "L2", level: "L2", children: [{ id: "p-l2-ballroom", name: "Ballroom", aliases: ["phòng tiệc"] }] },
        { id: "p-l3", name: "L3", level: "L3", children: [{ id: "p-l3-kitchen", name: "Kitchen", aliases: ["bếp"] }] },
      ],
    },
    {
      id: "t",
      name: "Tower",
      aliases: ["tháp"],
      children: [
        { id: "t-l10", name: "L10", level: "L10" },
        { id: "t-l11", name: "L11", level: "L11" },
        {
          id: "t-l12",
          name: "L12",
          level: "L12",
          aliases: ["tầng 12", "level 12", "12F"],
          children: [
            { id: "t-l12-cor", name: "Corridor", aliases: ["hành lang"], scopeBox: "SB_L12_COR" },
            { id: "t-l12-rooms", name: "Guest rooms", aliases: ["guest room", "phòng khách sạn"] },
          ],
        },
        { id: "t-l13", name: "L13", level: "L13", children: [{ id: "t-l13-cor", name: "Corridor", aliases: ["hành lang"] }] },
        { id: "t-rf", name: "Roof", level: "RF" },
      ],
    },
  ],
  disciplines: ["arc", "str", "mep-hvac", "mep-pl", "mep-fp", "mep-el", "mep-elv"],
  packages: [
    { id: "facade", name: "Façade", aliases: ["facade", "mặt dựng", "curtain wall"] },
    { id: "prefab-bathroom-pods", name: "Bathroom pods", aliases: ["pod"] },
  ],
  milestones: [{ id: "ifc-tower", name: "IFC tower", date: "2027-02-15", zones: ["t"] }],
};

/** Sheet numbers: discipline letters, level (two digits, B1, RF), number. "FP-12-101", "A-03-201", "S-B1-101". */
export const HOTEL_SHEET_NAMING = { pattern: "^(?<discipline>[A-Z]{1,2})-(?<level>B\\d|\\d{2}|RF)-\\d{3}$", example: "M-12-101" };

export interface HotelLine {
  title: string;
  excerpt?: string;
  path?: string;
  issue?: { discipline?: string; level?: string };
  zone: string | string[] | null;
  discipline: string | string[] | null;
}

export const HOTEL_LINES: HotelLine[] = [
  // English mail subjects and chat lines.
  { title: "Sprinkler main clashes with transfer beam on L12 corridor", zone: "t-l12-cor", discipline: ["mep-fp", "str"] },
  { title: "Please confirm duct routing at level 12 before Thursday", zone: "t-l12", discipline: "mep-hvac" },
  { title: "RFI: ceiling height in the lobby", zone: "p-l1-lobby", discipline: "arc" },
  { title: "Kitchen exhaust hood connection L3", zone: "p-l3-kitchen", discipline: "mep-hvac" },
  { title: "Roof: chiller plinth size to confirm with structure", zone: "t-rf", discipline: ["mep-hvac", "str"] },
  { title: "B2 sump pit drainage layout updated", zone: "b-b2", discipline: "mep-pl" },
  { title: "Car park ventilation fans B1", zone: "b-b1-park", discipline: "mep-hvac" },
  { title: "Lunch on Friday?", zone: null, discipline: null },
  { title: "Facade panel mock-up visit next week", zone: null, discipline: null },
  { title: "Cable tray route through ballroom ceiling", zone: "p-l2-ballroom", discipline: ["mep-el", "arc"] },
  { title: "Level 13 corridor lighting layout", zone: "t-l13-cor", discipline: "mep-el" },
  { title: "Guest rooms L12: bathroom pod delivery sequence", zone: "t-l12-rooms", discipline: null },
  { title: "Column C4 size change at level 11", zone: "t-l11", discipline: "str" },
  { title: "Fire hydrant location on ground floor", zone: "p-l1", discipline: "mep-fp" },
  { title: "Updated architectural partitions for 12F", zone: "t-l12", discipline: "arc" },
  { title: "CCTV camera positions in the lobby", zone: "p-l1-lobby", discipline: "mep-elv" },
  { title: "AHU room access door on roof", zone: "t-rf", discipline: "mep-hvac" },
  { title: "Water supply riser L10 to L13", zone: ["t", "t-l10", "t-l13"], discipline: "mep-pl" },
  { title: "Slab opening for duct shaft at B1", zone: "b-b1", discipline: ["str", "mep-hvac"] },
  { title: "Meeting minutes: coordination meeting 14 Dec", zone: null, discipline: null },
  { title: "Can someone check the B2 pump room drawings?", zone: "b-b2", discipline: "mep-pl" },
  { title: "Revised structural slab thickness for level 10", zone: "t-l10", discipline: "str" },
  { title: "VRF outdoor units on the roof need structural support", zone: "t-rf", discipline: ["mep-hvac", "str"] },
  { title: "Lobby ceiling finishes approved by the client", zone: "p-l1-lobby", discipline: "arc" },
  { title: "Ballroom chandelier power supply", zone: "p-l2-ballroom", discipline: "mep-el" },
  { title: "Busway route at L11", zone: "t-l11", discipline: "mep-el" },
  { title: "Hydrant pipe in basement 1 car park", zone: "b-b1-park", discipline: "mep-fp" },
  { title: "Tower crane tie-in at level 13 slab", zone: "t-l13", discipline: "str" },
  { title: "Access control readers at podium entrances", zone: "p", discipline: "mep-elv" },
  { title: "Drainage falls on the roof terrace", zone: "t-rf", discipline: "mep-pl" },
  { title: "Partition types for guest rooms", zone: "t-l12-rooms", discipline: "arc" },
  { title: "Chilled water pipes in L12 ceiling void", zone: "t-l12", discipline: "mep-hvac" },
  { title: "Kitchen grease trap location", zone: "p-l3-kitchen", discipline: "mep-pl" },
  { title: "Electrical switchboard room B1", zone: "b-b1", discipline: "mep-el" },
  { title: "Facade mullion fixings to slab edge level 12", zone: "t-l12", discipline: ["str", "arc"] },

  // Vietnamese mail subjects and chat lines.
  { title: "Ống gió va chạm dầm tầng 12", zone: "t-l12", discipline: ["mep-hvac", "str"] },
  { title: "Điều chỉnh vị trí đầu phun chữa cháy hành lang tầng 12", zone: "t-l12-cor", discipline: "mep-fp" },
  { title: "Bản vẽ cấp thoát nước tầng hầm 2", zone: "b-b2", discipline: "mep-pl" },
  { title: "Kiến trúc: cao độ trần sảnh", zone: "p-l1-lobby", discipline: "arc" },
  { title: "Kết cấu cột trục C tầng 11", zone: "t-l11", discipline: "str" },
  { title: "Hệ thống điều hòa bếp tầng 3", zone: "p-l3-kitchen", discipline: "mep-hvac" },
  { title: "Tủ điện tầng mái", zone: "t-rf", discipline: "mep-el" },
  { title: "Camera điện nhẹ khu sảnh", zone: "p-l1-lobby", discipline: "mep-elv" },
  { title: "Ngày mai họp lúc 9h", zone: null, discipline: null },
  { title: "Thoát nước mái", zone: "t-rf", discipline: "mep-pl" },
  { title: "Bãi đỗ xe hầm 1 thiếu quạt thông gió", zone: "b-b1-park", discipline: "mep-hvac" },
  { title: "Mặt dựng kính khối đế", zone: "p", discipline: null },
  { title: "Phòng tiệc tầng 2: bố trí đèn chiếu sáng", zone: "p-l2-ballroom", discipline: "mep-el" },
  { title: "Đường ống cấp nước phòng khách sạn tầng 12", zone: "t-l12-rooms", discipline: "mep-pl" },
  { title: "Sửa lại cốt thép sàn tầng 10", zone: "t-l10", discipline: "str" },
  { title: "Hành lang tầng 13 thiếu đầu báo khói", zone: "t-l13-cor", discipline: "mep-fp" },
  { title: "Dời ống thoát nước khu bếp", zone: "p-l3-kitchen", discipline: "mep-pl" },
  { title: "Lắp đặt FCU tầng 11", zone: "t-l11", discipline: "mep-hvac" },
  { title: "Báo cáo tiến độ tuần 50", zone: null, discipline: null },
  { title: "Họp phối hợp MEP thứ năm", zone: null, discipline: null },
  { title: "Cập nhật bản vẽ kết cấu dầm chuyển tầng 12", zone: "t-l12", discipline: "str" },
  { title: "Ống thoát nước sàn tầng 13 bị trùng cột", zone: "t-l13", discipline: "mep-pl" },
  { title: "Bếp tầng 3 cần thêm hút mùi", zone: "p-l3-kitchen", discipline: "mep-hvac" },
  { title: "Điện chiếu sáng hành lang tầng 13", zone: "t-l13-cor", discipline: "mep-el" },
  { title: "Hệ thống PCCC tầng hầm 1", zone: "b-b1", discipline: "mep-fp" },
  { title: "Tháp: đổi vị trí phòng kỹ thuật tầng mái", zone: "t-rf", discipline: null },
  { title: "Sảnh tầng 1 đổi vật liệu hoàn thiện sàn", zone: "p-l1-lobby", discipline: "arc" },
  { title: "Khối đế tầng 2 phòng tiệc thiếu lối thoát hiểm", zone: "p-l2-ballroom", discipline: "arc" },
  { title: "Cấp nước nóng phòng khách sạn", zone: "t-l12-rooms", discipline: "mep-pl" },
  { title: "Tủ điện tầng 10 quá tải", zone: "t-l10", discipline: "mep-el" },
  { title: "Ống gió hầm 2 va chạm máng cáp", zone: "b-b2", discipline: ["mep-hvac", "mep-el"] },
  { title: "Lịch nghỉ Tết của công trường", zone: null, discipline: null },
  { title: "Mặt dựng tháp: chi tiết neo kính", zone: "t", discipline: null },
  { title: "Thông gió bãi xe hầm 1", zone: "b-b1-park", discipline: "mep-hvac" },
  { title: "Báo khói hành lang tầng 12", zone: "t-l12-cor", discipline: "mep-fp" },
  { title: "Trần thạch cao sảnh khách sạn", zone: "p-l1-lobby", discipline: "arc" },

  // Files in the project folder (the folder source's title and path).
  { title: "Sheet PDF changed: FP-12-101 Sprinkler layout.pdf", path: "04_MEP/FP/L12/FP-12-101 Sprinkler layout.pdf", zone: "t-l12", discipline: "mep-fp" },
  { title: "Sheet PDF changed: A-03-201 Kitchen plan.pdf", path: "02_ARC/A-03-201 Kitchen plan.pdf", zone: "p-l3-kitchen", discipline: "arc" },
  { title: "Sheet PDF added: S-B1-101 Foundation plan.pdf", path: "03_STR/S-B1-101 Foundation plan.pdf", zone: "b-b1", discipline: "str" },
  { title: "Sheet PDF changed: M-RF-001 Roof plant.pdf", path: "04_MEP/M-RF-001 Roof plant.pdf", zone: "t-rf", discipline: "mep-hvac" },
  { title: "Sheet PDF changed: E-01-110 Lobby lighting.pdf", path: "05_ELEC/E-01-110 Lobby lighting.pdf", zone: "p-l1-lobby", discipline: "mep-el" },
  { title: "Revit model changed: HTL_ARC_Central.rvt", path: "Models/HTL_ARC_Central.rvt", zone: null, discipline: "arc" },
  { title: "Revit model changed: HTL_MEP_Tower.rvt", path: "Models/HTL_MEP_Tower.rvt", zone: "t", discipline: null },
  { title: "PDF added: TR-045 Issued for coordination.pdf", path: "Transmittals/TR-045 Issued for coordination.pdf", zone: null, discipline: null },
  { title: "Sheet PDF changed: P-12-201 Guest room plumbing.pdf", path: "06_PL/P-12-201 Guest room plumbing.pdf", zone: "t-l12-rooms", discipline: "mep-pl" },
  { title: "Navisworks model changed: HTL_Clash_L13.nwd", path: "Clash reports/Navis/HTL_Clash_L13.nwd", zone: "t-l13", discipline: null },
  { title: "Sheet PDF changed: A-05-301 Curtain wall details.pdf", path: "02_ARC/Facade/A-05-301 Curtain wall details.pdf", zone: null, discipline: "arc" },
  { title: "Sheet PDF changed: M-B2-101 Carpark ventilation.pdf", path: "04_MEP/HVAC/B2/M-B2-101 Carpark ventilation.pdf", zone: "b-b2", discipline: "mep-hvac" },
  { title: "Spreadsheet changed: Door schedule L1.xlsx", path: "Excel/Door schedule L1.xlsx", zone: "p-l1", discipline: "arc" },
  { title: "Sheet PDF changed: S-12-105 Transfer beam L12.pdf", path: "03_STR/S-12-105 Transfer beam L12.pdf", zone: "t-l12", discipline: "str" },
  { title: "Sheet PDF added: T-01-010 CCTV lobby.pdf", path: "07_ELV/T-01-010 CCTV lobby.pdf", zone: "p-l1-lobby", discipline: "mep-elv" },
  { title: "Sheet PDF changed: A-RF-101 Roof plan.pdf", path: "02_ARC/A-RF-101 Roof plan.pdf", zone: "t-rf", discipline: "arc" },
  { title: "Sheet PDF changed: S-02-110 Ballroom long span beams.pdf", path: "03_STR/S-02-110 Ballroom long span beams.pdf", zone: "p-l2-ballroom", discipline: "str" },
  { title: "Sheet PDF added: P-B2-020 Sump pumps.pdf", path: "04_MEP/PL/P-B2-020 Sump pumps.pdf", zone: "b-b2", discipline: "mep-pl" },
  { title: "Document changed: Letter to client re payment.docx", path: "Correspondence/Letter to client re payment.docx", zone: null, discipline: null },

  // Issues (clash import, BCF, the issues tool): their fields first.
  { title: "New clash: Duct clashes with beam", issue: { discipline: "mep-hvac", level: "Level 12" }, zone: "t-l12", discipline: "mep-hvac" },
  { title: "New clash: Pipe vs cable tray", issue: { discipline: "mep-pl", level: "B1" }, zone: "b-b1", discipline: "mep-pl" },
  { title: "New issue: Sprinkler head too close to light", issue: { level: "L12" }, zone: "t-l12", discipline: "mep-fp" },
  { title: "New issue: Door swing clash in corridor", issue: { level: "13" }, zone: "t-l13-cor", discipline: "arc" },
  { title: "New clash: Column too close to ramp", issue: { discipline: "str", level: "B2" }, zone: "b-b2", discipline: "str" },
  { title: "New issue: Missing fire damper", issue: { discipline: "mep-hvac", level: "RF" }, zone: "t-rf", discipline: "mep-hvac" },
  { title: "New issue: Ceiling void too shallow", issue: { discipline: "arc", level: "L3" }, zone: "p-l3", discipline: "arc" },
  { title: "New clash: Va chạm ống nước và dầm", issue: { discipline: "mep-pl", level: "Tầng 12" }, zone: "t-l12", discipline: "mep-pl" },
  { title: "New clash: Clash 0034", issue: {}, zone: null, discipline: null },
  { title: "New clash: Kitchen drain vs slab", issue: { level: "L3" }, zone: "p-l3-kitchen", discipline: ["mep-pl", "str"] },
];
