# Appendix T — construction and BIM knowledge

Written 2026-12-12. Design only, no code. Cards BK01–BK20 (T.11), owner questions QBK1–QBK9 (T.12).
Cards are listed in [tasks.md](tasks.md). Related: Appendix J (scheduled checks), Appendix Q (model packs Q.4.2,
self-improving loop Q.7.1), Appendix Y (recipes).

Owner request: "Add all the knowledge of the construction industry and BIM to the project: ISO 19650,
model health checks, Autodesk model rules (Model Checker), ...".

## T.1 Summary

"All the knowledge" cannot be one big text file given to a model. Knowledge has five shapes, and
each shape has its own container in the Harness (T.3). The plan has three rules:

- **Rules and data first, model second.** What can be checked by a machine becomes a rule. A rule
  runs with no model and no tokens, and gives the same answer every time.
- **Every answer cites its source.** A source is a rule id, a pack and version, or a document and
  page in the knowledge base. No source: the agent says it does not know.
- **We ship only what we may ship.** Paid standards (ISO 19650, TCVN, EN) are never copied into the
  product. We ship our own checklists in our own words. The company loads its bought copy into its
  local knowledge base, and it stays on the company's PCs.

Nothing in the repo mentions ISO 19650, IDS, bSDD, Uniclass, COBie or Model Checker today
(checked with `grep` on 2026-12-12).

## Tóm tắt (tiếng Việt)

- **Mục tiêu:** đưa kiến thức ngành xây dựng và BIM vào Harness: ISO 19650, kiểm tra sức khoẻ model
  (model health), quy tắc model kiểu Autodesk Model Checker, IDS của buildingSMART, quy định Việt Nam.
- **Cách làm:** chia kiến thức thành 5 lớp: (a) tài liệu để tra cứu (RAG, có trích dẫn nguồn),
  (b) **quy tắc máy kiểm được** (JSON, có phiên bản, chạy không cần model AI), (c) skill / quy trình,
  (d) bảng thuật ngữ và bảng phân loại, (e) bộ câu hỏi eval để đo agent có biết thật không.
- **Nguyên tắc:** quy tắc và dữ liệu trước, model sau; câu trả lời nào cũng phải ghi nguồn.
- **Bản quyền (rất quan trọng):** ISO 19650, TCVN, EN là tài liệu trả tiền: **không** đóng gói nguyên
  văn vào sản phẩm. Ta tự viết checklist bằng lời của mình; công ty tự nạp bản đã mua vào kho kiến
  thức nội bộ (chỉ nằm trên máy công ty). Bộ check của Autodesk Model Checker: không sao chép; ta
  viết quy tắc riêng và cho phép **nhập file XML của chính người dùng**.
- **Tính năng chính:** danh mục quy tắc Model Health (MH-xxx) có điểm sức khoẻ và biểu đồ theo thời
  gian; kiểm tra tên file theo ISO 19650 (cấu hình theo BEP của dự án); mã trạng thái và trạng thái
  CDE; mẫu EIR / BEP / MIDP / TIDP; nhập và chạy IDS trên file IFC; nhập bộ check Model Checker.
- **Gói kiến thức (knowledge pack):** Core BIM (đi kèm app), Vietnam, ISO 19650 (checklist của ta),
  gói Công ty (BEP, tiêu chuẩn riêng, bản ISO đã mua — chỉ lưu nội bộ, chia sẻ qua thư mục Team sync).
- **Cần owner trả lời:** QBK1–QBK9 (T.12), nhất là: công ty đã mua ISO 19650 chưa, quy ước đặt tên
  đang dùng, ai là người duyệt gói quy tắc, và các số quyết định của Bộ Xây dựng cần tra.

## T.2 What exists today

| Piece | Where | Use in this plan |
|---|---|---|
| Knowledge base / RAG | `apps/core/src/knowledge/` (`service`, `rewrite`, `rerank`, `chunk`, `formats`, `localEmbed`), `docs/architecture.md` §8 | Layer (a): reference text with citations |
| Glossary | `apps/core/src/knowledge/glossary.json` (Vietnamese building-code abbreviations) | Layer (d): grows into VN / EN BIM terms |
| IFC and DXF | Worker `apps/knowledge-py` (`ifc.py`, `dxf.py`; `ifcopenshell` and `ezdxf` are pinned in `pyproject.toml`); tools `ifc.inspect`, `ifc.query`, `dxf.inspect`, `tables.extract` | IDS checks on IFC (T.7) run in the same worker |
| Checks | `apps/core/src/checks/checks.ts`, `packages/protocol/src/checks.ts`: kinds `revit_naming`, `revit_parameters`, `revit_warnings`, file checks; `checks/<projectId>.json` | Rule packs become one more check kind, so change sets and schedules run them unchanged |
| Scheduled checks | Appendix J | Health checks at night; failures become questions |
| Issues, BCF | `apps/core/src/issues/` (`store.ts`, `bcfImport.ts`), BCF 2.1 export, clash import | Rule failures become issues and BCF topics |
| Skills, profiles | `apps/core/src/skills/builtin.ts`, `apps/core/src/disciplines/store.ts` | Layer (c); profiles choose rule packs |
| Evals, improve | `evals/bim/*.json`, `apps/core/src/improve/` | Layer (e) |
| Audit log | `packages/protocol/src/audit.ts` | ISO 19650 audit trail (T.6.5) |
| Team sync | `apps/core/src/team/sync.ts` | Sharing company packs |

## T.3 Knowledge layers

| Layer | What it is | Container | Needs a model? | Example |
|---|---|---|---|---|
| (a) Reference text | Standards, guides, BEP, specs to read and quote | Knowledge base (RAG); chunks keep document, version, page | Yes, to answer; the citation is data | "What must a TIDP contain?" |
| (b) Rules | Statements a machine can test | Rule pack, format `t3lab.rules/1` (T.3.1) | **No** | "No CAD imports", "file name has 7 fields" |
| (c) Procedures | How to do a job, step by step | Skills (`$model-health` …), later recipes (Appendix Y) | Yes, small | "Prepare a model for sharing" |
| (d) Terms and tables | Glossaries, classification codes, status codes | JSON tables in a pack; used by query rewrite and by rules | No | Uniclass code lookup, "TKCS" = concept design |
| (e) Eval items | Questions and cases with a known right answer | `evals/bim/*.json` and fixtures per pack | Measures the model | 20 naming cases with pass / fail |

A fact goes to the lowest layer that can hold it: a number or a pattern is a rule or a table, not
a paragraph. Text is for meaning and reasons.

### T.3.1 The rule format `t3lab.rules/1`

One JSON file per pack, validated by a Zod schema in `packages/protocol/src/rules.ts` (new).

```json
{ "schema": "t3lab.rules/1", "pack": "core-bim", "version": "1.0.0",
  "rules": [ {
    "id": "MH-020", "title": "No imported CAD files",
    "host": "revit", "reads": "model_health_stats.cadImports",
    "test": { "op": "lte", "warn": 0, "fail": 5 },
    "severity": "major", "disciplines": ["ARC", "CnS", "MEP", "Prefab"],
    "why": "Imported CAD makes files heavy and brings bad line styles. Link the file instead.",
    "fix": "Delete the import and link the DWG, or redraw it with Revit lines.",
    "source": { "kind": "own", "ref": "T3Lab model health checklist 1.0" },
    "reviewed": "2026-12-12" } ] }
```

- **Tests are data, not code:** `lte`, `gte`, `eq`, `regex`, `in_table`, `filled`, `unique`,
  `fields` (for names, T.6.1), `count_where`. No script runs from a rule file.
- **Severity:** `info`, `minor`, `major`, `blocker`. A project file may change a threshold or turn a
  rule off, with a reason; the change is in the audit log.
- **`source` is required.** `own` (we wrote it), `standard` (name, part, clause given by a reviewer;
  no quoted text), `company` (their BEP), `imported` (Model Checker or IDS file, with file hash).
- **Versioned.** A result stores pack id, version and rule id, so an old report can be explained.
- **Engine:** `apps/core/src/rules/` (new). Input: facts from a host or a file. Output:
  `CheckResult`-like rows. It never calls a model.

## T.4 Sources and licences

"Check" in the table below was the belief before BK01. BK01 was done on 2026-12-14: the result is
in T.4.x (Licence register) and overrides the table where they differ. It is not legal advice.

| Source | What it gives | Licence status (check before use) | What we ship | What stays local |
|---|---|---|---|---|
| ISO 19650 parts 1–6 | Information management with BIM | Copyright ISO, paid. Part 6 (health and safety) is recent: check it is published | Our own checklists, summaries, rules and templates, in our words; clause references only after a reviewer reads a bought copy | The company's bought PDF, in its knowledge base |
| UK National Annex to ISO 19650-2 | Naming fields, status codes | Copyright BSI, paid: check | Field **structure** as a configurable template; code lists as defaults the project can edit | Bought copy |
| UK BIM Framework guidance | Free guidance on ISO 19650 | Free to download; licence to check (may forbid redistribution) | A link and our summary; ship text only if the licence allows | Downloaded PDFs |
| buildingSMART IFC 4.3 (also ISO 16739-1) | Schema, entity and property names | Published free online; licence believed CC BY-ND: check | Entity / property-set name tables (facts), links | — |
| buildingSMART IDS 1.0 | Machine-readable information requirements (XML) | Open standard; schema licence to check | An IDS reader, writer and checker; our own example IDS files | Project IDS files |
| buildingSMART bSDD | Online dictionaries of classes and properties | Free API; each dictionary has its own licence: check per dictionary | A lookup tool (online, cached), no bulk copy | Cache |
| BCF 2.1 / 3.0 | Issue exchange | Open | Already used (export, import) | — |
| Uniclass (NBS) | UK classification tables | Free; believed CC BY-ND: check (ND may block a changed format) | Tables if allowed, else an importer for the official files | Imported tables |
| OmniClass, MasterFormat, UniFormat (CSI) | US classification | OmniClass: free with terms, check. MasterFormat / UniFormat: paid licence | Nothing; an importer for a table the company owns | Imported tables |
| COBie | Asset data handover | US NBIMS and a British Standard version; both to check | Our own sheet / column checklist as rules; no spec text | Bought spec |
| LOD Specification (BIMForum) | Level of development per element | Free download with terms: check redistribution | Our own short LOD table and a link | The PDF |
| LOIN: EN 17412-1 (also an ISO number, to look up) | Level of information need | Paid | Our own LOIN template (purpose, geometry, information, documents) | Bought copy |
| Autodesk Model Checker for Revit (BIM Interoperability Tools) | A free add-in that runs XML check sets | Tool is free; licence of Autodesk's public check sets is **unclear**: do not copy them | Our own rules; an importer for an XML the **user** owns (T.8) | The user's XML |
| Revit model health practice | Common office knowledge | Ours: we write the checklist | Core BIM pack (T.5) | — |
| Vietnam: Decision 258/QĐ-TTg | Roadmap for BIM use in construction | Legal document; believed free to reproduce under Vietnamese IP law: check | Our summary, dates and thresholds as a table, link to the official text | — |
| Vietnam: Ministry of Construction BIM guidance decisions | General and detailed BIM guidance | Numbers and dates **to look up**; same legal status to check | Summary and checklist after a person reads them | Official PDFs |
| Vietnam: Construction Law, decrees and circulars that mention BIM | When BIM is required, what is handed over | Document numbers **to look up**; some decrees were replaced recently | Summary with an "as of" date | Official PDFs |
| QCVN (national technical regulations) | Mandatory technical rules (fire, housing, access …) | Legal documents: status to check | Glossary entries and links; the text only if allowed | Official PDFs in the knowledge base |
| TCVN (national standards) | Voluntary standards, including ISO 19650 adopted as TCVN (to look up) | Usually sold: treat as copyrighted until checked | Nothing but titles and our notes | Bought copies |

### T.4.x Licence register (BK01, read 2026-12-14)

Read on 2026-12-14 from the pages named in the last column. This is a reading of public pages by an
AI agent, not legal advice. **Ship** = our own words, facts (names, codes) and links inside the
GPL app and the Core pack. **RAG** = text we may load into the local knowledge base of a user or
company. **Link** = only a link and our summary. Terms in the table column "Licence" are as the
page states them; "not stated" means the page we could open did not say.

Rules that apply to every row:
- **GPL and CC BY-ND do not mix.** An unchanged file under CC BY-ND may sit next to the app with
  its own notice and credit (mere aggregation); we must not edit it, translate it, or turn it into
  our own table. Names and codes as plain facts are not the licensed text, but a **copied table**
  is an adaptation. Where a row says "importer", the user downloads the official file; we ship code.
- **No text of a paid or all-rights-reserved source in a shipped pack.** Rule 2 of T.4 stays.
- A fact we cannot confirm is marked **UNCONFIRMED** and treated as "Link / company pack only"
  until a person reads the page named.

| # | Source | Licence found | GPL app | RAG (our packs) | Attribution | URL checked | Confirmed |
|---|---|---|---|---|---|---|---|
| 1 | ISO 19650-1 to -5 | Copyright ISO, sold. ISO says copying any part, also into software, needs written permission; internal copies need a licence extension | Our own words only; no clause text | Company pack only, from a copy the company bought | None for our own words | iso.org/copyright.html; iso.org/terms-conditions-licence-agreement.html (via search result; page itself 403 / not opened) | Yes (rule); page text not opened |
| 2 | ISO 19650-6:2025 (BS EN ISO 19650-6:2025) | Same ISO copyright. **Published**: ISO record gives edition 1, 2025-01 (one news item says 2023; ISO record taken as right) | Same as row 1 | Same as row 1 | None | iso.org/standard/82705.html (403; read through search summary) and knowledge.bsigroup.com 19650-6 page | Published: yes. Date: from search summary only |
| 3 | UK National Annex to ISO 19650-2 | Copyright BSI, sold (ANSI / BSI store). The free Cambridge CDBB "National Annex guidance" PDF exists; its licence **not found** | Field structure as a template we design (a fact about layout), default codes only if a reviewer confirms they are not a copy of the table | Company pack from the bought copy | None | knowledge.bsigroup.com; cdbb.cam.ac.uk/files/national_annex_guidance.pdf (no notice found in the text we got) | Paid status: yes. Free guidance licence: **UNCONFIRMED** |
| 4 | UK BIM Framework guidance (ukbimframework.org) | Free to read. No licence or reuse statement found on the pages and PDFs we could open (Guidance Part B PDF: no notice found; site moved to a Notion page that gave no text) | **Link only** | Do not load into a shipped pack. A user may load downloaded PDFs locally | Link and title | ukbimframework.org/guidance/ (redirects to ukbimframeworkguidance.notion.site); Guidance Part B PDF | **UNCONFIRMED**: treat as all rights reserved until someone reads a PDF imprint |
| 5 | buildingSMART IFC 4.3 (ISO 16739-1) | Formal releases: **CC BY-ND 4.0**, copyright buildingSMART International. Uses outside the licence need written consent. Parts based on other standards excluded. buildingSMART, openBIM and IFC are registered marks | Entity and property-set **names as facts** and links, written by us. No copied doc text, no edited copy of the schema | Link; a user may load the HTML locally | Credit "IFC, buildingSMART International, CC BY-ND 4.0" and the marks | github.com/buildingSMART/IFC4.3.x-development (README); ifc43-docs.standards.buildingsmart.org (via search summary; the live pages returned 403 to our fetch) | Yes (README read); site notice from search summary |
| 6 | buildingSMART IDS 1.0 | LICENSE file of the IDS repository: **CC BY-ND 4.0**, copyright buildingSMART International. IDS 1.0 became a final standard in June 2024 (search summaries; GitHub release page not opened) | Our own reader, writer and checker code (we implement the spec). XSD may be shipped **unchanged** with its notice, or fetched at run time. Our own example IDS files are ours | Link | Credit buildingSMART and the licence | github.com/buildingSMART/IDS (LICENSE) | Licence: yes. 1.0 date: from search only |
| 7 | buildingSMART bSDD | Code repository is **MIT** (copyright 2020 buildingSMART International). The README says the data and service source are **not** published there. Terms of use and per-dictionary licences **not found** (pages returned 403 / 404) | Lookup tool against the live API, no bulk copy, no bundled dictionary | Cache per user, cleared on request, per dictionary only after its licence is read | Show dictionary name and URL with every result | github.com/buildingSMART/bSDD (README, LICENSE) | Repo: yes. Data terms: **UNCONFIRMED** |
| 8 | BCF 2.1 / 3.0 | Open standard; schemas on GitHub (not re-read here; the licence file was not opened) | Already shipped (export, import) | Link | Credit buildingSMART | Not opened in BK01 | **UNCONFIRMED** (low risk: already shipped, so BK01 follow-up: read the BCF-XML repository LICENSE) |
| 9 | Uniclass (NBS) | **CC BY-ND 4.0**. Free for personal and commercial use. NBS says do **not** adapt the tables or add your own codes (ask NBS for changes) | Unchanged official tables may sit in the app with the notice; an importer that reads the official file is safest. No edited or merged table | Yes, unchanged, as a lookup | "Uniclass, NBS, CC BY-ND 4.0" (wording not fixed by the page) | uniclass.thenbs.com/download | Yes |
| 10 | OmniClass (CSI) | Copyright and registered mark of CSI. CSI sells licences; using it in an end-user product or software needs a licence. The old free terms page (omniclass.org/license) could not be fetched | Nothing; importer for a table the company holds a licence for | Company pack only | n/a | csiresources.org/omniclass (no terms text); csiresources.org pages via search summary | Paid / licence needed: from search summary; **UNCONFIRMED** in detail |
| 11 | MasterFormat (CSI) | CSI protects it as its property; licence terms given on request (masterformat@csinet.org); search results describe paid licensing | Nothing | Company pack only | n/a | csiresources.org/standards/masterformat/terms-of-use | Not shippable; terms text not shown to us |
| 12 | UniFormat (CSI) | Copyright CSI; single-user licence bars copying and passing on (search summary of the CSI licence). Page itself gave no terms | Nothing | Company pack only | n/a | csiresources.org/uf-eula (via search) | **UNCONFIRMED** text; treat as not shippable |
| 13 | COBie | US: NIBS NBIMS-US copyright; v4 licence bars changes, derivative works and **use to train or feed AI tools**; some pages say CC (conflict). UK BS 1192-4:2014 is BSI-paid and now withdrawn | Our own column / sheet checklist as rules; no spec text, no spec tables | Not NBIMS text. Company pack from a bought BS copy | None for our words | nibs.org/?p=5442 (NBIMS-US v4 IP terms, via search); buildingsmart.org COBie v3 PDF; BSI catalogue | Conflict between sources: **UNCONFIRMED** which licence covers COBie v3 |
| 14 | BIMForum LOD Specification | Copyright BIMForum (site footer 2026: all rights reserved). Editions 2017, 2021 supplement and 2025 Part I carry **CC BY-NC-ND 4.0** (search summary of PDF notices); 2015 edition: written permission needed. BIMForum holds an AIA licence for the original definitions. Contact LOD@BIMForum.org | Our own short LOD table + link. **NC makes the PDF unfit to ship** in a product that may be sold or bundled | Link; a user may load the PDF locally | Credit BIMForum | bimforum.org/LOD/ (footer); LOD-Spec-2025-Part-I-Official.pdf (via search) | Footer: yes. CC variant per edition: from search summary; **UNCONFIRMED** for 2025 Part II |
| 15 | LOIN: EN 17412-1:2020 | Copyright CEN / national bodies, sold. **Replaced** by ISO 7817-1:2024 (first edition 2024-06, adopted as EN ISO 7817-1:2024); EN 17412-1 withdrawn mid-2024 | Our own LOIN template. Cite **ISO 7817-1:2024** as the current number | Company pack only | None | genorma.com/en/standards/en-17412-1-2020; evs.ee; normy.normoff.gov.sk (search results) | Yes (withdrawn / replaced; exact withdrawal date differs by body) |
| 16 | Autodesk Model Checker for Revit (BIM Interoperability Tools) | Tool free for licensed Revit users. Software EULA and check-set terms **not found**. Help text is CC BY-NC-SA 3.0. API unsupported from version 10.0 (Revit 2026) | Our own rules; an importer for the user's own XML. Do **not** copy Autodesk check sets | The user's own XML, company pack | n/a | interoperability.autodesk.com/modelchecker.php (via search); help.autodesk.com/view/AIT4RVT | EULA: **UNCONFIRMED**; do-not-copy stays |
| 17 | Revit model health practice | Our own writing | Yes (Core pack) | Yes | None | n/a | Yes |
| 18 | Vietnam: Decision 258/QĐ-TTg (17 March 2023) | State legal document. Vietnamese IP law (Law 50/2005/QH11, Art. 15) excludes legal and administrative documents and their official translations from copyright (read in the WIPO and Wikimedia summaries; amendments 2009, 2019, 2022 not checked for Art. 15). Status "in force" per a legal database | Our summary, dates, thresholds and a link | Yes: the official text may be loaded; keep source and "as of" date | Name the document and issuer | thuvienphapluat.vn/documents/law.aspx?id=U%3DRVNU56azTl; dulieuphapluat.vn; wipo.int/wipolex (via search) | Legal status of the text: yes (statute summary). **Stage-2 dates disagree across sources (2024, 2025, 2026): a reviewer must read the original** |
| 19 | Vietnam: MoC BIM guidance | Ministry decisions: same Art. 15 status. 1057/QĐ-BXD (2017, temporary) replaced by 348/QĐ-BXD (2 April 2021). One search preview claims a new general guidance, Decision 1986/QĐ-BXD of 18 November 2026: **not verified** | Summary and checklist after a person reads the text | Official PDFs: yes | Document number and date | luatvietnam.vn (Decision 347 and 348 pages); dns1.moc.gov.vn guidance PDFs (via search) | 348 and 1057: yes. **1986/QĐ-BXD: UNCONFIRMED** (one preview only) |
| 20 | Vietnam: Construction Law, decrees and circulars on BIM | Same Art. 15 status. A news item says Decree 217/2026/NĐ-CP requires BIM for new works of class II and up at the feasibility stage: **single source, UNCONFIRMED** | Summary with an "as of" date, after a reviewer fills in the numbers | Yes, official text, with source and date | Document number | baomoi.com / baoxaydung (via search) | **UNCONFIRMED**: do not write the decree number or date into a pack until a reviewer reads the original (rule 3) |
| 21 | QCVN (national technical regulations) | Legal documents. Art. 15 should apply, but a QCVN is often issued as a ministry circular that **incorporates** a standard under its own copyright; not checked | Glossary entries and links | Official PDFs: yes if the text is the regulation itself; ask the reviewer per file | Document number | Not opened in BK01 | **UNCONFIRMED** per file |
| 22 | TCVN (national standards), e.g. TCVN 14177-1:2024 and -2:2024 (ISO 19650-1, -2 adopted) | Voluntary standards sold by the national body; treat as copyrighted. Titles are facts. MoC published drafts and guidance PDFs; their licence was not read | Titles and our own notes only | Company pack only, from a bought copy | None | thuvienphapluat.vn TCVN 14177-1:2024 page; dns1.moc.gov.vn (via search) | Titles / numbers: yes. Licence: **UNCONFIRMED** (assumed paid) |

### Result for BK01

- **22 sources read** (one row per source in the T.4 table, with ISO 19650-6 split from parts 1 to 5).
- **Cannot be shipped as text:** ISO 19650 (all parts), UK National Annex, OmniClass, MasterFormat, UniFormat, EN 17412-1 / ISO 7817-1, TCVN, COBie spec text, the BIMForum LOD PDF (NC), Autodesk's check sets. They enter only through the company pack.
- **Can ship, with a notice and no edits:** Uniclass, IFC 4.3 and IDS (CC BY-ND, credit buildingSMART / NBS). Facts we write ourselves are free. Vietnamese legal texts may be loaded as RAG text.
- **Could not be confirmed (a person must read before use):** UK BIM Framework guidance licence, bSDD data and terms, BCF licence file, UniFormat and OmniClass terms text, COBie v3 licence, Model Checker EULA, BIMForum 2025 Part II terms, ISO and BSI pages (403 to our fetch), Vietnamese Stage-2 dates, Decision 1986/QĐ-BXD and Decree 217/2026/NĐ-CP (single sources), QCVN and TCVN licences.
- Several pages (buildingSMART standards site, bSDD site, ISO, CDBB PDFs) answered 403 or returned no text to our fetch. Rows marked "via search" rest on search-engine summaries of the page, not on the page text itself.
- Nothing in the table above is "check" any more: each source is either ship, link or company-pack-only. Rows 3, 4, 7, 8, 10, 12, 13, 16, 20 to 22 stay unconfirmed and are held at the safer option.

Three rules follow from the table:

1. A pack that ships with the app contains only `own` content, facts (names, codes) and links.
2. Every paid or unclear text enters through the **company pack**, which never leaves the company.
3. We do not write a clause number, decision number or date from memory. A reviewer fills it from
   the document, and the rule's `reviewed` date records when.

## T.5 Model health check

### T.5.1 Rule catalogue (first version, Revit)

"Exists" means the read tool is already called by the Harness code (`query_elements`,
`get_warnings`, `get_model_info`, `list_views`, `list_sheets`, `list_types`, `export_room_data`,
`elements.values`). The add-in repository `thanhtranarch/t3lab_mcp-revit` was **not** read for this
plan: confirm each name there (BK06). "New" means one new read-only method, `model_health_stats`,
that returns all counts in one call (fast, one pass over the model). Thresholds are starting values;
the owner's BIM manager sets the real ones (QBK4).

| Id | Rule | Reads | Warn / fail (start) | Severity |
|---|---|---|---|---|
| MH-001 | Warnings count | `get_warnings` (exists) | 300 / 1000 | major |
| MH-002 | Warnings of serious types (overlapping walls, duplicate instances, room not enclosed …) | `get_warnings` grouped by text (exists; type list is ours) | 1 / 50 | major |
| MH-003 | Warnings grew since last check | health history (T.5.3) | +20 / +100 | minor |
| MH-010 | File size | `get_model_info` (exists; size field to confirm) | 300 MB / 600 MB | minor |
| MH-020 | Imported CAD (not linked) | new | 0 / 5 | major |
| MH-021 | Linked CAD count | new | 20 / 50 | minor |
| MH-022 | Revit links not loaded or not pinned | new | 0 / 1 | major |
| MH-023 | Linked files with an absolute or personal path | new | 0 / 1 | minor |
| MH-030 | In-place families | new (or `query_elements`, to confirm) | 10 / 50 | major |
| MH-031 | Families over a size limit | new | 5 / 20 over 2 MB | minor |
| MH-032 | Unused families and types (purgeable) | new (a dry count; never purges) | 200 / 1000 | minor |
| MH-033 | Family names that break the naming rule | `list_types` + `revit_naming` (exists) | 0 / 20 | minor |
| MH-040 | Model groups; groups with one use; nested groups | new | 50 / 200 | minor |
| MH-041 | Detail items, lines and filled regions drawn in model views | new | project value | info |
| MH-050 | Views not on a sheet | `list_views` + `list_sheets` (exists) | 100 / 500 | minor |
| MH-051 | Views with no view template | `list_views` (field to confirm) | 20 % / 50 % | minor |
| MH-052 | View and sheet names that break the naming rule | `revit_naming` (exists) | 0 / 10 | major |
| MH-053 | Total views and sheets | exists | project value | info |
| MH-060 | Worksets: workshared file with elements on the wrong workset (per rule table) | new | 0 / 100 | major |
| MH-061 | Design options still in the model | new | 0 / 5 | minor |
| MH-062 | Phases beyond the agreed list | `list_phases` (exists) | 0 / 1 | minor |
| MH-070 | Rooms / spaces unplaced, not enclosed or redundant | `export_room_data` (exists; flags to confirm) | 0 / 10 | major |
| MH-071 | Areas unplaced | new | 0 / 10 | minor |
| MH-080 | Duplicate Mark values in one category | `elements.values` (exists) | 0 / 20 | major |
| MH-081 | Required parameters empty | `revit_parameters` (exists) | 0 / 5 % | major |
| MH-082 | Elements with no level, or far from their level | new | 0 / 50 | minor |
| MH-090 | Project base point, survey point and shared coordinates differ from the agreed values | new | any difference = fail | blocker |
| MH-091 | Levels and grids not pinned, or not matching the lead model | `list_datums` (exists; pinned flag to confirm) | 0 / 1 | major |
| MH-100 | Materials, line patterns, fill patterns, text styles: count and names from imports ("IMPORT-…") | new | 50 / 300 | info |
| MH-110 | Starting view is not a light "splash" view | new | fail if a 3D or heavy view | info |

Other hosts come later with the same format: `host: "ifc"` rules work for Tekla, Archicad and
SketchUp exports (T.7); AutoCAD gets a small pack (layers, xrefs, purge) after Revit works.

### T.5.2 Profiles per discipline

The discipline profile lists rule packs and overrides. Examples of differences: MEP turns on system
and connector rules (unconnected connectors, elements with no system); CnS turns on analytical and
rebar-host rules; Prefab makes MH-080 and assembly marks a blocker; ARC makes MH-070 a blocker. The
first version ships one table of overrides per discipline; details are for the BIM manager (QBK4).

### T.5.3 Results, score and history

- **Where it runs:** on demand (`rules.run`, skill `$model-health`, a button in the project page);
  after a change set (a check of kind `rule_pack`, scope "changed" where a rule supports it); on a
  schedule (Appendix J, checks step, no model).
- **Output:** one report per run (JSON, as batch reports do), a table artifact, and for each failed
  rule with elements one **issue** (grouped, not one per element) with element ids, so BCF 2.1
  export works. Re-running updates the same issue instead of adding one (key: model + rule id).
- **Health score:** 100 minus points per failed rule (blocker 15, major 6, minor 2, info 0; warn
  counts half), not below 0. The weights are in the pack, so the score can be explained. The score
  is a trend tool, not a grade for people (T.13).
- **History:** `data/health/<projectId>/<modelKey>.jsonl`, one line per run: date, pack versions,
  score, value per rule. The project page shows a trend line per model and the rules that moved.

## T.6 ISO 19650 as features

We do not teach the text. We give the tools a team uses when it works the ISO 19650 way.

| # | Feature | What it does | Notes |
|---|---|---|---|
| T.6.1 | Information container naming checker | A project defines its name as ordered fields with a separator. Each field has a type: fixed list, code table, pattern or number with length. The checker reports **which field** is wrong and why, and can suggest the fixed name. Works on file names in a folder, Revit sheet numbers, view names and export names | The default template has the fields commonly used with the UK annex (project, originator, functional breakdown, spatial breakdown, form, discipline, number): **check** against the bought annex and the project's BEP. Vietnamese projects often use their own order: the template is fully configurable |
| T.6.2 | Status (suitability) and revision codes | A code table per project: work in progress, shared, published. Commonly quoted values are S0–S4 for shared states and A / B for published ones: **check**, they come from the UK annex, not from ISO 19650 itself. Rules: the status in the title block equals the status in the name / metadata; the revision format fits the state (for example a "P" revision is not on a published file: check) | Table, not code |
| T.6.3 | CDE states | A file or change set carries a state: **WIP, Shared, Published, Archived**. The Harness does not become a CDE. It reads the state from the folder or the CDE's metadata and blocks or warns: for example the agent must not write to a Published file | A folder-to-state map in the project file; connectors (ACC, SharePoint, Revizto) later |
| T.6.4 | Templates and checklists | EIR, BEP (pre- and post-appointment), MIDP, TIDP, responsibility matrix, mobilisation checklist, delivery-team capability summary: document templates written by us, plus a checklist as rules of kind "document has section X" | The agent fills a draft from project data; a person owns the result |
| T.6.5 | Responsibility matrix | A table: task or deliverable × party × role. Used by rules ("every TIDP row has an owner") and by issues (who gets it) | Links to disciplines and agents per discipline |
| T.6.6 | Audit trail | Maps what ISO 19650 expects of a CDE (who changed what, when, which state and revision) onto the audit log: change set applied = revision event; state change = new audit action `state_changed`; rule pack run = `rules_run` with pack versions | Small additions to `packages/protocol/src/audit.ts` |
| T.6.7 | Delivery check before sharing | Skill `$iso19650-share`: run naming, status, health and IDS checks on a model before it moves from WIP to Shared; produce one report to attach | Combines T.5, T.6.1, T.6.2, T.7 |

## T.7 IDS (Information Delivery Specification)

IDS is the highest-value open source in the table: it is already a machine-readable rule format,
made by buildingSMART, and tools on both sides of a contract can read it.

| Step | What | How |
|---|---|---|
| Import | Read an `.ids` file into the project | Parse in the worker; keep the file and its hash; show specifications as a table |
| Check IFC | Run the IDS against an IFC export | `ifctester` (part of IfcOpenShell) in `apps/knowledge-py`. Licence believed LGPL-3.0, the same as `ifcopenshell` already used as a separate process: **check**, and keep it a separate process |
| Results | Pass / fail per specification and element | Issues with IFC GlobalId (the code already has `ifcGuidFromUniqueId`), BCF export, one row in the health history |
| Live Revit checks | Map IDS facets to Revit where possible | Property and attribute facets → `revit_parameters`-style rules through a mapping table (IFC property set and name → Revit parameter; IFC class → Revit category). Classification, material and part-of facets: best effort. What cannot be mapped is listed, never dropped silently |
| Generate IDS | Write an IDS from a project's requirements | From rules of kind `filled` / `in_table` and from an EIR table (element, property, stage); validated against the IDS schema before saving. A model may help draft the table; the file is built by code |

## T.8 Autodesk Model Checker compatibility

- **Import only what the user owns.** The user picks an XML check set (made with the Model Checker
  Configurator, or downloaded by them under Autodesk's terms). We do not ship Autodesk's check sets.
- **Convert, best effort,** to `t3lab.rules/1` with `source.kind: "imported"` and the file hash.
  Check types we expect to map: element counts with filters (category, parameter value, type or
  instance), "must be zero" checks, parameter filled or matching, naming patterns. Checks that use
  features we do not have (for example custom code or special API lists) are not mapped.
- **Report** after import: mapped, mapped with a difference (and what), not mapped (and why).
- **Run** in our engine, so imported checks appear in the same score, issues and schedules.
- The XML format is not a documented standard as far as we know: build from the user's sample files
  and keep tests on them (QBK6). A format change in a new release breaks only the importer.

## T.9 How knowledge reaches the agent

| Path | Used for | Detail |
|---|---|---|
| RAG with citations | Layer (a) | Existing search. New: chunks from packs carry pack id, version, source date; the answer shows document and page. A stale source (T.10) adds a warning line |
| Rules as tools | Layer (b) | `rules.list` (packs and rules for this project), `rules.run` (pack or rule ids, target: open model, IFC file, folder; read-only), `rules.explain` (why, fix, source, thresholds, last results). The agent explains results; it does not compute them |
| Skills | Layer (c) | `$model-health`, `$iso19650-naming`, `$iso19650-share`, `$ids-check`, `$bep-draft`, `$model-checker-import`. Each skill names the tools and packs it needs |
| Glossary and tables | Layer (d) | VN / EN terms (BEP = "kế hoạch thực hiện BIM", CDE = "môi trường dữ liệu chung" …) extend `glossary.json` through packs; used in query rewrite, and shown as hover help. Tool `tables.lookup` for classification and status codes |
| Discipline profiles | Choice | A profile lists the packs and rule overrides for CnS, ARC, MEP, Prefab; the project file may add or remove |
| Local model | Cost | Rules need no model. Explaining results is a small-model job (model slots, Q.4.3). Not repeated here |

### T.9.1 Knowledge packs

Same idea as model packs in Q.4.2: small parts, loaded when needed, described by a manifest.

| Pack | Content | Who writes it | Ships? |
|---|---|---|---|
| **Core BIM** | Model health rules (T.5), base glossary, IFC name tables, skills, eval items | T3Lab | Yes, with the app |
| **ISO 19650** | Our checklists, naming and status templates, document templates, skills, eval items | T3Lab; reviewed against a bought copy | Yes, after BK01 |
| **Vietnam** | Summaries of the BIM roadmap and guidance, VN / EN glossary, QCVN / TCVN title index, thresholds table with "as of" date | T3Lab + a Vietnamese reviewer | Yes, after BK01 and QBK3 |
| **Company** | BEP, naming convention, company standards, bought ISO / TCVN text, imported Model Checker XML, project IDS files | The company's BIM manager | Never. Local, shared through the Team sync folder |

- **Manifest** `t3lab.knowledgepack/1`: id, version, language, licence note per item, source dates,
  files (rules, tables, skills, documents, evals) with hashes, minimum app version.
- **Updates without an app release:** the app reads a pack index (a JSON file next to the GitHub
  release files; free, Appendix V) and offers the new version. IT policy can pin versions or turn
  the online check off; the Team sync folder can be the only source.
- **Order of rule sources:** core < ISO 19650 / Vietnam < company < project file. A later layer may
  override a threshold or disable a rule, never silently: the report shows the override.

## T.10 Quality

| Measure | How |
|---|---|
| Eval groups per pack | `evals/bim/iso19650.json` (questions whose answer must cite the right checklist item), `naming-containers.json` (names with the wrong field marked), `health-rules.json` (rule cases on recorded facts from sample models), `ids.json` (IFC + IDS fixtures with known pass / fail), `vietnam-bim.json`. Rule cases are plain unit tests too: no model needed |
| Citation check | An eval item fails when the answer has no source or the wrong source |
| Source freshness | Each source has `checkedOn` and `reviewEvery` (for example 6 months for law, 12 for standards). A stale source shows in the pack page and in answers |
| Review before publish | A pack version has states draft → reviewed → published. "Reviewed" needs a named person (BIM manager or owner); recorded in the manifest and the audit log |
| False alarm tracking | Every issue from a rule can be closed as "not a problem" with a reason. A rule with many such closes is listed for review; this feeds the loop in Q.7.1 (link, not repeated) |
| Golden models | 2–3 small sample models (a clean one and a dirty one) with expected results per rule; recorded facts in the repo, the `.rvt` files with the owner (QBK7) |

## T.11 Build cards

Size: S = up to a day, M = a few days, L = a week or more. "Add-in" = needs a change in
`thanhtranarch/t3lab_mcp-revit` and a real Revit test by the owner.

| Id | Title | What | Files (main) | Done when | Size | Add-in |
|---|---|---|---|---|---|---|
| BK01 | Licence register | Read the licence of every source in T.4; write the result and date into this file | `roadmap/t-bim-knowledge.md` | No "check" left for a source we ship from | S | — |
| BK02 | Rule format | Schema `t3lab.rules/1`, validation, tests | `packages/protocol/src/rules.ts` | Parse / reject tests pass; schema hash pinned | M | — |
| BK03 | Rule engine | Run rules on facts; results as check results; check kind `rule_pack` | `apps/core/src/rules/`, `checks/checks.ts`, `protocol/src/checks.ts` | A pack runs after a change set and in a scheduled run, with no model | M | — |
| BK04 | Pack format and loader | Manifest `t3lab.knowledgepack/1`, load order, overrides, pack page in Settings | `packages/protocol/src/packs.ts`, `apps/core/src/packs/`, desktop page | Core pack loads; an override shows in the report | M | — |
| BK05 | Rule tools | `rules.list`, `rules.run`, `rules.explain` (read-only) | `apps/core/src/rules/tools.ts` | Agent answers "why did MH-020 fail" with the source | S | — |
| BK06 | Health facts in Revit | Confirm existing read tools; add `model_health_stats` | add-in repo; `apps/core/src/hosts/` | One call returns all "new" counts of T.5.1 on a real model in under 30 s | M | **Yes** |
| BK07 | Core BIM pack v1 | Rules MH-001…MH-110, discipline overrides, glossary, `$model-health` | `packs/core-bim/`, `skills/builtin.ts` | Rules that need only existing tools run today; the rest after BK06 | M | partly |
| BK08 | Score, history, trend | Score, `data/health/…jsonl`, trend in the project page, table artifact | `apps/core/src/rules/health.ts`, desktop | Two runs show a trend and the rules that moved | M | — |
| BK09 | Issues from rules | Grouped issues, update on re-run, BCF export with element ids | `apps/core/src/issues/store.ts` | Re-run does not duplicate; BCF opens in a viewer | S | — |
| BK10 | Naming checker | Field template, code tables, checker for files, sheets, views; `$iso19650-naming` | `apps/core/src/rules/naming.ts`, project file | Reports the wrong field for 20 test names; template editable | M | — |
| BK11 | Status, revision, CDE state | Code tables, state map by folder, rules, write guard on Published | `protocol/src/rules.ts`, permissions | A write to a Published file is refused with a clear message | M | — |
| BK12 | ISO 19650 pack v1 | Our checklists, templates (EIR, BEP, MIDP, TIDP, matrix), `$bep-draft`, `$iso19650-share` | `packs/iso19650/` | Reviewed against a bought copy by a named person | L | — |
| BK13 | Audit mapping | Actions `rules_run`, `state_changed`, pack versions in rows | `packages/protocol/src/audit.ts` | Audit export shows them | S | — |
| BK14 | IDS import and IFC check | `ifctester` in the worker, tool `ids.check`, results to issues; `$ids-check` | `apps/knowledge-py/src/t3lab_knowledge/ids.py`, core tool | Fixtures give the known pass / fail; licence note in `pyproject.toml` | M | — |
| BK15 | IDS to Revit, IDS writer | Mapping table IFC → Revit; generate IDS from requirements | `apps/core/src/rules/ids.ts` | Unmapped facets are listed; output validates against the schema | L | — |
| BK16 | Model Checker import | XML → rules, import report | `apps/core/src/rules/modelChecker.ts` | The owner's sample XML imports; the report lists unmapped checks | M | — |
| BK17 | Vietnam pack v1 | Summaries, thresholds table, glossary, title index | `packs/vietnam/` | Every number and date has a source a person checked | M | — |
| BK18 | Company pack and sync | Create a company pack from a folder; share by Team sync; never uploaded | `apps/core/src/packs/`, `team/sync.ts` | A second PC gets the pack from the shared folder | M | — |
| BK19 | Evals and freshness | Eval groups of T.10, stale-source warning, review states | `evals/bim/`, `apps/core/src/improve/` | Eval run reports a score per pack | M | — |
| BK20 | Pack updates | Pack index, update offer, IT policy pin | `apps/core/src/packs/update.ts`, policy | A new pack version installs without a new app | S | — |

Order: BK01 → BK02 → BK03 → BK04 → BK05 → BK07 (existing tools) → BK09 → BK08 → BK06 → BK10 →
BK11 → BK13 → BK14 → BK19 → BK12 → BK16 → BK17 → BK18 → BK15 → BK20. BK01 can start at once and
blocks only what ships text or tables from others. BK06 is the only card that must change the add-in;
BK07 is partly waiting for it. User guide pages come with BK07, BK10, BK14 (T57 rule).

## T.12 Owner questions

**2026-12-12:** the owner gave Claude full authority. Answers and the questions that still need facts are in [decisions.md](decisions.md).

| Id | Question | Blocks |
|---|---|---|
| QBK1 | Has the company bought ISO 19650 (which parts, English or the Vietnamese TCVN version) and the UK annex? Who may read them to review our checklists? | BK12 |
| QBK2 | Which naming convention do real projects use now: the ISO 19650 / UK fields, a client's rule, or the company's own? Please give 2–3 real BEPs or naming documents | BK10, BK11 |
| QBK3 | Which Vietnamese documents matter most in daily work (BIM roadmap, Ministry guidance, which QCVN / TCVN)? Who is the Vietnamese reviewer who confirms numbers and dates? | BK17 |
| QBK4 | Who is the BIM manager who sets thresholds and approves a rule pack before it is published? One person or one per discipline? | BK07, BK19 |
| QBK5 | Is the health score shown to the whole team or only to the BIM coordinator? (It must not rank people.) | BK08 |
| QBK6 | Does the company use Autodesk Model Checker today? If yes, please give the XML check sets in use | BK16 |
| QBK7 | Can we get 2–3 sample models (one clean, one with known problems) per discipline for tests? | BK06, BK19 |
| QBK8 | Do clients ask for IDS, COBie or a classification (Uniclass, OmniClass, a Vietnamese system) today? Which first? | BK14, BK15 |
| QBK9 | May packs be updated from the Internet (GitHub release files), or only from the Team sync folder? | BK20 |

## T.13 Risks

| Risk | Level | What we do |
|---|---|---|
| Copyright: shipping text or tables we may not ship | High | BK01 first; shipped packs hold only our own words, facts and links; paid text only in the company pack; licence note per item in the manifest |
| Wrong or too strict rules cause false alarms, and people stop reading results | High | Start with few rules and mild thresholds; BIM manager review; "not a problem" close with a reason; noisy rules listed for review; overrides per project |
| Outdated regulations (Vietnamese decrees change; standards get new editions) | High | "As of" date on every legal summary; freshness warning; pack updates without an app release; the agent says the date of its source |
| Wrong clause or decision numbers written from memory | Medium | Rule 3 of T.4: numbers only from a document a named person read |
| Performance on big models (hundreds of MB, many links) | Medium | One `model_health_stats` call with one pass; `auto` lane so a person in Revit goes first (J); time limit per rule; scheduled runs at night; no rule that opens every view |
| The agent "explains" a rule wrongly | Medium | `rules.explain` returns the pack's own text; evals with a citation check |
| Model Checker XML or IDS mapping is partial | Medium | The import report lists every unmapped check; never a silent pass |
| The score is used to judge people | Medium | Score per model, not per user; QBK5 |
| Add-in versions differ between PCs | Low | A rule names the method it needs; a missing method gives "not checked", not "passed" |
| Scope too wide ("all knowledge") | Medium | Packs in stages; each pack needs an owner, a reviewer and evals before it is published |
