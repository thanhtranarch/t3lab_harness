/**
 * Error texts the Core sends are English (they also go to logs, the CLI and agents). The UI shows
 * the common ones in the UI language by pattern; values (names, ids, paths) are kept as sent.
 * A message with no pattern is shown as the Core wrote it. Terms stay in English per GLOSSARY.md.
 */
import type { Lang } from "./index";

type Rule = [RegExp, (m: RegExpExecArray) => string];

const VI: Rule[] = [
  [/^Project not found$/, () => "Không tìm thấy project."],
  [/^Conversation not found$/, () => "Không tìm thấy cuộc chat."],
  [/^Knowledge base not found$/, () => "Không tìm thấy knowledge base."],
  [/^Memory not found$/, () => "Không tìm thấy memory."],
  [/^Pipeline not found$/, () => "Không tìm thấy pipeline."],
  [/^Device not found$/, () => "Không tìm thấy thiết bị."],
  [/^Unknown provider account: (.+)$/, (m) => `Không có tài khoản nhà cung cấp ${m[1]}.`],
  [/^Unknown agent: (.+)$/, (m) => `Không có agent ${m[1]}.`],
  [/^Unknown process agent/, () => "Không có process agent này."],
  [/^(?:The project has no folder|No project folder is set)\. Set one in the project settings\.$/, () => "Project chưa có thư mục. Hãy chọn thư mục trong cài đặt project."],
  [/^Revit with the T3Lab Revit add-in is not running/, () => "Revit (có add-in T3Lab Revit MCP) chưa chạy. Hãy mở Revit; chưa cài add-in thì vào Kết nối → Ứng dụng & MCP → Cài đặt."],
  [/^AutoCAD with the T3Lab AutoCAD add-in is not running/, () => "AutoCAD (có add-in T3Lab CAD MCP) chưa chạy. Hãy mở AutoCAD; chưa cài add-in thì vào Kết nối → Ứng dụng & MCP → Cài đặt."],
  [/^Batch runs over closed Revit files are not available/, () => "Chạy hàng loạt trên file Revit đang đóng không dùng được với add-in T3Lab Revit MCP (chưa có cách kiểm tra phiên bản file, trả lời hộp thoại khi mở nền, chạy thử và áp dụng). Không file nào được mở. Hãy mở model trong Revit và nhờ trợ lý."],
  [/^(Revit|AutoCAD) change sets can no longer be applied/, (m) => `Không thể áp dụng bộ thay đổi ${m[1]} từ T3Lab Harness nữa: add-in giờ nằm ở repo riêng và chưa có chạy thử hay áp dụng hàng loạt. Không có gì thay đổi. Hãy bỏ bộ này và nhờ trợ lý làm lại bằng các tool ${m[1]} (mỗi thay đổi hỏi trước và là một bước Undo).`],
  [/^Another open change set also changes .+ of this one \(also changed in: (.+)\)\. Nothing was changed\./, (m) => `Một change set đang mở khác cũng thay đổi cùng đối tượng hoặc file (cũng thay đổi trong: ${m[1]}). Không có gì thay đổi. Hãy duyệt cả hai, rồi vẫn áp dụng hoặc bỏ một bộ.`],
  [/^Revit did not answer: (.+)$/, (m) => `Revit không trả lời: ${m[1]}`],
  [/^Flagged by the safety scanner: (.+?)\. Check (?:.+), then accept it anyway if it is fine\.$/, (m) => `Trình quét an toàn đã đánh dấu: ${m[1]}. Hãy kiểm tra, rồi chỉ chấp nhận nếu không có vấn đề.`],
  [/^Only the desktop app can call (.+)$/, (m) => `Chỉ ứng dụng trên máy tính mới làm được việc này (${m[1]}).`],
  [/^This device may not call (\S+)\./, (m) => `Thiết bị này không được phép làm việc này (${m[1]}). Hãy đổi quyền trong Settings → Devices trên máy tính.`],
  [/^This device was revoked/, () => "Thiết bị này đã bị thu hồi quyền. Hãy ghép nối lại từ máy tính."],
  [/^The CLI token cannot call (.+)$/, (m) => `Token CLI không gọi được ${m[1]}.`],
  [/^Turned off by your organization's policy\.$/, () => "Chính sách của tổ chức đã tắt chức năng này."],
  [/^Turned off in Settings → Features\.$/, () => "Đã tắt trong Cài đặt → Tính năng."],
  [/^Turned off for the team by its Owner\.$/, () => "Chủ nhóm đã tắt chức năng này cho cả nhóm."],
  [/^Turned off for this project\.$/, () => "Đã tắt cho dự án này."],
  [/^Lead only$/, () => "Chỉ trưởng nhóm"],
  [/^Owner only$/, () => "Chỉ chủ nhóm"],
  [/^Member only$/, () => "Chỉ thành viên"],
  [/^The app for this sign-in is set by your organization\.$/, () => "Tổ chức của bạn đã đặt ứng dụng cho phần đăng nhập này."],
  [/^The Microsoft app or tenant for this PC changed\./, () => "Ứng dụng hoặc tenant Microsoft của máy này đã thay đổi. Hãy đăng nhập lại trong Kết nối → Microsoft 365."],
  [/^You are signed in, but Microsoft did not allow the sources: (.+)$/, (m) => `Bạn đã đăng nhập, nhưng Microsoft chưa cho phép các nguồn: ${m[1]}`],
  [/^The sign-in timed out\. Press Connect again\.$/, () => "Đăng nhập đã hết thời gian chờ. Hãy bấm Kết nối lại."],
  [/^Microsoft did not sign you in: (.+)$/, (m) => `Microsoft chưa cho bạn đăng nhập: ${m[1]}`],
  [/^Microsoft gave no answer about the sources\./, () => "Microsoft chưa trả lời về các nguồn. Bạn vẫn đang đăng nhập."],
  [/^The APS app for this PC changed\./, () => "Ứng dụng APS của máy này đã thay đổi. Hãy đăng nhập lại Autodesk trong Kết nối."],
  [/^settings\.url: A manual proxy needs an address$/, () => "Proxy thủ công cần có địa chỉ."],
  [/^settings\.url: Use a proxy address such as (\S+)$/, (m) => `Hãy nhập địa chỉ proxy, ví dụ ${m[1]}.`],
  [/^No model is set up\./, () => "Chưa chọn model. Hãy chọn model trong một chat trên máy tính trước."],
  [/^clientRequestId (\S+) was already used for a different (\S+) request$/, (m) => `Mã yêu cầu ${m[1]} đã được dùng cho một yêu cầu ${m[2]} khác.`],
  [/^"(.+)" is already used by another tool server\. Choose another id\.$/, (m) => `"${m[1]}" đã được dùng cho một tool server khác. Hãy chọn id khác.`],
  [/^No extension (.+)$/, (m) => `Không có tiện ích ${m[1]}.`],
  [/^It did not answer within (\d+) s\./, (m) => `Server không trả lời trong ${m[1]} giây. Kiểm tra lệnh có khởi động MCP server qua stdio, hoặc URL có phải MCP server (và Revit hay AutoCAD đang mở nếu server cần).`],
  [/^"(.+)" is not an agent to route to/, (m) => `"${m[1]}" không phải agent để định tuyến; hãy chọn model cho agent native.`],
  [/^Unknown routing eval: (.+)$/, (m) => `Không tìm thấy lần so sánh ${m[1]}.`],
  [/^No eval cases match$/, () => "Không có ca eval nào phù hợp."],
  [/^The draft is larger than (\S+) MB and was not saved$/, (m) => `Bản nháp lớn hơn ${m[1]} MB nên không được lưu.`],
  [/^Attachments are not available$/, () => "Không đính kèm được ở đây."],
  [/^(.+) (?:is|are) not available(?: in this (?:setup|installation))?$/, (m) => `Chức năng này không dùng được ở đây (${m[1]}).`],
];

/** The Core's English error in the UI language, or as sent when no pattern matches. */
export function translateCoreError(message: string, lang: Lang): string {
  if (lang !== "vi") return message;
  for (const [re, fmt] of VI) {
    const m = re.exec(message.trim());
    if (m) return fmt(m);
  }
  return message;
}
