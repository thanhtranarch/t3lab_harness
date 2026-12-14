# Vietnamese UI glossary

How T3Lab Harness words things in Tiếng Việt (`vi.ts`). Keep it consistent: when you add a
string, use the term below. Diacritics use the modern placement (hủy, hóa, thủy), NFC.

## Kept in English

Vietnamese BIM and software teams use these words as they are; a translation would be less
clear or would clash with the names in Revit, AutoCAD and the vendors' own UIs.

| Term | Why |
|---|---|
| Revit, AutoCAD, Civil 3D, Navisworks, SketchUp, Archicad, Tekla Structures, BIM 360, ACC, APS, Autodesk Docs, Autodesk Viewer | Product names |
| IFC, BCF, DXF, DWG, PDF, CSV, JSON, YAML, Markdown, GlobalId, ElementId | Formats and ids, as in the files |
| model (AI model and BIM model) | "model Revit", "model AI" is what people say; "mô hình" would be ambiguous between the two |
| agent | Common in Vietnamese software talk; "tác nhân" only for the graph's actors |
| change set | A T3Lab object; the UI shows it next to Apply / Discard, which are translated |
| pipeline | Common; "đường ống" would read as plumbing |
| token, prompt, embedding, chunk, vector, rerank (as "xếp hạng lại" in sentences), OCR, PCA, UMAP | Technical terms people search for |
| MCP, ACP, CLI, Hub, harness, Core | Protocol and component names |
| Labs | The name of the Settings page for advanced features, as in other apps |
| sheet, view, family, workset, level, workshared, central, detached | Revit's own words, as Vietnamese Revit users say them |
| clash | As in Navisworks Clash Detective |
| Artifact | A T3Lab object (a document, table, drawing or page an agent makes in a chat); "artifact" is kept in Vietnamese, with the type names Markdown, CSV, SVG, Mermaid, HTML (decision QA5) |
| issue | As in BCF and ACC Issues |
| recipe | A T3Lab object (a saved script that runs again without a model); kept like "script" |
| Tailscale, Wi-Fi, LAN, keychain, plug-in, add-in | As in Windows and the vendors |
| proxy, no-proxy, PAC, TLS, PEM | As in the Windows Internet settings and IT documents |

## Translated

| English | Tiếng Việt |
|---|---|
| Apply | Áp dụng |
| Discard | Bỏ |
| Review | Duyệt |
| Cancel | Hủy |
| Stop (a run) | Dừng |
| Allow / Deny | Cho phép / Từ chối |
| Allow once / for this chat / always in this project | Cho phép một lần / trong chat này / Luôn cho phép trong dự án này |
| Approval, approval needed | Phê duyệt, Cần phê duyệt |
| Auto (permission mode; the model choice is "Auto model") | Tự động |
| Accept edits (permission mode) | Chấp nhận chỉnh sửa |
| Ask / Read-only (levels only an IT policy sets) | Hỏi / Chỉ đọc |
| Save, Edit, Delete, Remove, Add | Lưu, Sửa, Xóa, Gỡ, Thêm |
| Project script (a command saved for a project, run by click in a terminal window) | script dự án ("script" kept in English, as in Revit and pyRevit talk) |
| Undo | Hoàn tác |
| Install / Uninstall | Cài / Gỡ cài đặt ("Cài đặt" alone means Settings) |
| Settings | Cài đặt |
| Connections | Kết nối |
| Knowledge, knowledge base | Tri thức, kho tri thức |
| Memory, a memory | Bộ nhớ, ghi nhớ |
| Drawings | Bản vẽ |
| Skills | Kỹ năng |
| Batch run | Chạy hàng loạt, lượt chạy hàng loạt |
| Improve | Cải thiện |
| Devices, pair, revoke | Thiết bị, ghép đôi, thu hồi |
| Run (of an agent), run summary | Lượt chạy, Tóm tắt lượt chạy |
| Turn (model turn) | Lượt |
| Tool, tool call | Công cụ, lệnh gọi công cụ |
| Handoff, hand off | Chuyển giao |
| Delegate, delegated | Giao việc, được giao |
| Parallel + judge | Song song + giám khảo |
| Subagent, subagents (several agents opened at once, each on its own task) | agent con |
| Discipline (a team: ARC, CnS, MEP, Prefab; their codes stay as they are) | bộ môn |
| Group chat, moderator, round-robin | Trò chuyện nhóm, người điều phối, lần lượt |
| Fallback | Dự phòng |
| Run guards | Giới hạn lượt chạy |
| Scheduled check, a schedule (checks that run on a timer) | Kiểm tra theo lịch, lịch kiểm tra ("Đổi lịch kiểm tra" in the audit log) |
| Run now | Chạy ngay |
| Needs you (the list of questions scheduled runs leave) | Cần bạn trả lời |
| Inbox (one list of approvals, questions and finished subagent runs in every chat) | Hộp thư đến |
| Mute (a question, for N days) / Dismiss | Tạm ẩn / Bỏ qua |
| Context, Context Inspector | Ngữ cảnh, Trình xem ngữ cảnh |
| Composer | Khung soạn |
| Source, citation, passage | Nguồn, trích dẫn, đoạn |
| Only from sources | Chỉ từ nguồn |
| Element, parameter, category | Đối tượng, tham số, danh mục |
| Object (Tekla), entity (SketchUp, AutoCAD); entity handle (an AutoCAD id) | Đối tượng, thực thể; handle thực thể |
| Computed, not run (a preview worked out without running the tool) | Tính toán, chưa chạy |
| Read back (the check after Apply) | Đọc lại |
| Staged (waiting for review) | Đang chờ |
| Local / Cloud / This PC / Office network | Cục bộ / Đám mây / Máy này / Mạng văn phòng |
| Provider | Nhà cung cấp |
| Server | Máy chủ |
| PC (the user's computer) | Máy tính, máy này |
| Team sync, team folder | Đồng bộ nhóm, thư mục nhóm |
| Follow / Publish (team sync roles) | Theo dõi / Xuất bản |
| Conflict copy | Bản sao xung đột |
| Root certificate, certificate store | Chứng chỉ gốc, kho chứng chỉ |
| Network (Settings page) | Mạng |
| Display name (the name the user gives an account or agent) | Tên hiển thị |
| Environment variable, environment variables (Runtime of an agent) | Biến môi trường |
| Not set up (a Connections row with nothing configured; never "0 connected") | Chưa thiết lập |
| N connected / N ready / N installed / N stopped / N failed (the status of a Connections row: a count, then the state) | N đã kết nối / N sẵn sàng / N đã cài / N đã dừng / N lỗi |
| Models and agents, Apps and tools, Access from outside (the groups of the Connections list) | Model và agent, Ứng dụng và công cụ, Truy cập từ bên ngoài |
| Other apps (the short name of "Use T3Lab in other apps" in the Connections list) | Ứng dụng khác |
| Windows only | Chỉ Windows |
| Team, agent team (not team sync or Teams posts) | Nhóm agent |
| Lead (the agent of a team that gives out the work) | Trưởng nhóm |
| Member (an agent in a team, with a role) | Thành viên |
| Template (a built-in starting point, such as the BIM coordination template) | Mẫu |

## Not translated in this step

- Error texts that the Core sends (`RpcFailure` messages, permission reasons, tool results,
  check messages, Revit and AutoCAD add-in messages). The UI shows them as they come.
- Text that goes to the model: harness instructions, `/search` attachment text, grounded rules.
  The agent's answer language is its own setting ("Agent answers in").
- Content: chat titles, agent names and notes, built-in skills, eval cases, release notes,
  the licence list.
