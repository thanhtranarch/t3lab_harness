/** A hotel project used by the tests (AB.3 example, a little larger). Not exported from the package. */
export const HOTEL_ZONES_JSON = {
  tree: [
    {
      id: "b",
      name: "Basements",
      children: [
        { id: "b-b2", name: "B2", level: "B2", aliases: ["hầm 2"] },
        { id: "b-b1", name: "B1", level: "B1", aliases: ["hầm 1"] },
      ],
    },
    {
      id: "p",
      name: "Podium",
      aliases: ["khối đế"],
      children: [
        { id: "p-l1", name: "L1", level: "L1", children: [{ id: "p-l1-lobby", name: "Lobby", aliases: ["sảnh"] }] },
        { id: "p-l3", name: "L3", level: "L3", children: [{ id: "p-l3-kitchen", name: "Kitchen", aliases: ["bếp"] }] },
      ],
    },
    {
      id: "t",
      name: "Tower",
      aliases: ["tháp"],
      children: [
        {
          id: "t-l12",
          name: "L12",
          level: "L12",
          aliases: ["tầng 12", "level 12", "12F"],
          children: [{ id: "t-l12-cor", name: "Corridor", aliases: ["hành lang"], scopeBox: "SB_L12_COR" }],
        },
        { id: "t-l13", name: "L13", level: "L13", children: [{ id: "t-l13-cor", name: "Corridor" }] },
        { id: "t-rf", name: "Roof", level: "RF" },
      ],
    },
  ],
  disciplines: ["arc", "str", "mep-hvac", "mep-pl", "mep-fp", "mep-el", "mep-elv"],
  packages: [
    { id: "facade", name: "Façade", aliases: ["mặt dựng"] },
    { id: "prefab-bathroom-pods", name: "Bathroom pods", aliases: ["pod"] },
  ],
  milestones: [
    { id: "ifc-tower", name: "IFC tower", date: "2027-02-15", zones: ["t"] },
    { id: "podium-handover", name: "Podium handover", date: "2026-12-20", zones: ["p"] },
  ],
};
