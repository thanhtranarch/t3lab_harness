# Hỏi dự án từ một kênh Teams

Mọi người trong một nhóm Microsoft Teams có thể hỏi một dự án trong T3Lab Harness bằng cách nhắc tên (@), ví dụ `@Harness tầng 2 có bao nhiêu cửa chưa có cấp chống cháy?`. Harness trả lời trên máy của bạn, **chỉ đọc**, và đăng câu trả lời vào kênh dưới dạng thẻ.

English: [Ask a project from a Teams channel](teams-questions.md).

> **Chưa thử trong một nhóm thật.** Tính năng này làm theo những gì Microsoft mô tả cho outgoing webhook. Lần thử thật đầu tiên (chữ ký, tunnel, kênh riêng tư) vẫn chưa làm. Nếu trang này khác với những gì Teams hiện cho bạn, hãy báo cho T3Lab.

## Cách hoạt động

1. Chủ nhóm thêm một **outgoing webhook** vào nhóm. Teams đặt cho nó một tên (tên mọi người sẽ nhắc @) và hiện **khóa bảo mật** một lần duy nhất.
2. Khi có người nhắc tên webhook, Teams gửi tin nhắn tới máy này qua địa chỉ công khai của **Truy cập từ xa** trong Harness (tunnel của chính bạn, ví dụ Tailscale Funnel hoặc Cloudflare tunnel).
3. Harness kiểm tra Teams đã ký tin nhắn bằng khóa của dự án. Tin nhắn đã trả lời rồi hoặc quá cũ bị từ chối.
4. Trong vài giây, Harness trả lời trong luồng: "Đang xử lý".
5. Trợ lý trả lời câu hỏi trong cuộc trò chuyện **Microsoft Teams** của dự án, chỉ với công cụ đọc. Không có gì được thay đổi từ Teams: không có công cụ ghi nào được đưa ra, và cuộc trò chuyện được coi là của một người gọi chỉ đọc.
6. Câu trả lời được đăng vào kênh dưới dạng thẻ qua **URL webhook Workflows** của dự án (URL dùng cho Đăng lên Teams). Thẻ ghi mô hình nào đã trả lời và đã dùng công cụ nào. Đường dẫn thư mục được rút gọn thành tên tệp.

## Cần có

- Một dự án trong Harness.
- **URL webhook Workflows** của dự án đã lưu trong **Kết nối → Teams** (phần trên cùng của trang). Câu trả lời được đăng qua URL này.
- **Truy cập từ xa** đã bật và có địa chỉ công khai (**Kết nối → Truy cập từ xa**). Teams gọi máy này qua địa chỉ đó. Xem [Truy cập từ xa](web-chats.md).
- Một mô hình mà Trợ lý dùng được (xem bên dưới).
- Một chủ nhóm được phép thêm outgoing webhook. Cài đặt Teams của công ty có thể không cho phép outgoing webhook; nếu không thấy mục này, hãy hỏi bộ phận IT.

## Thiết lập

1. Trong Harness, mở **Kết nối → Teams** và chọn dự án.
2. Ở phần **Câu hỏi từ Teams**, sao chép **URL callback**. URL kết thúc bằng `/teams/outgoing`. Nếu trang báo cần đặt địa chỉ công khai trước, hãy làm việc đó trong **Kết nối → Truy cập từ xa**.
3. Trong Teams, mở nhóm, rồi **Quản lý nhóm → Ứng dụng → Tạo outgoing webhook**. Nhập tên (ví dụ `Harness`), dán URL callback, thêm mô tả ngắn và bấm **Tạo**.
4. Teams hiện **khóa bảo mật**. Sao chép ngay: Teams không hiện lại khóa này.
5. Quay lại Harness, dán khóa vào **Khóa bảo mật** và bấm **Lưu khóa**. Trạng thái đổi thành **Đã đặt** kèm ngày hôm nay.
6. Trong một kênh thường của nhóm đó (không phải kênh riêng tư), viết `@Harness` và câu hỏi của bạn.

Khóa là bí mật: ai có khóa đều gửi được câu hỏi tới máy bạn. Harness giữ khóa trong keychain của Windows (Credential Manager) hoặc Keychain của macOS, không bao giờ trong tệp cài đặt, và không hiện lại. Trong trình duyệt không có ứng dụng desktop, khóa chỉ nằm trong bộ nhớ đến khi Core dừng.

## Mô hình nào trả lời

Harness không tự chọn mô hình. Theo thứ tự, Harness dùng:

1. mô hình của tin nhắn cuối bạn gửi trong cuộc trò chuyện **Microsoft Teams** của dự án (mở cuộc trò chuyện đó trong Harness và gửi một tin nhắn với mô hình bạn muốn; cuộc trò chuyện xuất hiện sau câu hỏi đầu tiên),
2. **Tự động**, nếu bạn đã chọn mô hình cho nó trong **Cải thiện → Bộ định tuyến agent**,
3. mô hình của cuộc trò chuyện mới nhất của dự án.

Nếu không có cái nào, thẻ sẽ báo Harness không có mô hình để trả lời.

## Giới hạn

- Mỗi dự án một câu hỏi một lúc; câu thứ hai nhận "vẫn đang trả lời, hãy hỏi lại sau một phút".
- Tối đa 6 câu hỏi mỗi dự án mỗi phút.
- Một lượt dừng sau 5 phút.
- Nếu một công cụ đọc cần phê duyệt, yêu cầu chờ ở máy như thường lệ. Không ai phê duyệt được từ Teams.
- Thẻ trả lời bị cắt ở khoảng 12.000 ký tự. Câu trả lời đầy đủ nằm trong cuộc trò chuyện **Microsoft Teams** của dự án trong Harness.

## Dừng hoặc gỡ

- Dừng cho một dự án: **Kết nối → Teams → Câu hỏi từ Teams → Gỡ** (hỏi lại một lần). Khóa bị xóa khỏi keychain.
- Dừng tất cả cùng lúc: tắt **Truy cập từ xa**. Teams sẽ không nhận được trả lời.
- Trong Teams, chủ nhóm có thể xóa outgoing webhook trong **Quản lý nhóm → Ứng dụng**.

## Dành cho IT

- Trường chính sách `teamsInbound`: `"off"` tắt câu hỏi từ Teams và từ chối lưu khóa. `teamsPosts: "off"` cũng tắt chúng. `webConnector: "off"` đóng cổng nghe mà chúng dùng. Xem hướng dẫn triển khai IT.
- Cổng nghe chỉ gắn vào `127.0.0.1:47383`; tunnel của người dùng chuyển tiếp tới đó. Yêu cầu có chữ ký không khớp được tính như token sai (5 lần trong 10 phút từ một địa chỉ, sau đó địa chỉ đó phải chờ).
- Không có gì của yêu cầu (khóa, header, nội dung) được ghi vào log.

## Khi có trục trặc

| Vấn đề | Cách thử |
|---|---|
| Teams báo webhook không phản hồi | Kiểm tra Truy cập từ xa đang bật và tunnel đang chạy. Mở địa chỉ của URL callback (bỏ `/teams/outgoing`) trong trình duyệt: một câu trả lời ngắn `not_found` nghĩa là tunnel tới được Harness. |
| Teams báo lỗi ngay sau khi nhắc tên | Khóa có thể sai. Tạo lại webhook trong Teams, rồi dán khóa mới và bấm **Lưu khóa**. |
| Có "Đang xử lý" nhưng không có thẻ trả lời | Kiểm tra URL webhook Workflows bằng **Gửi thẻ thử** ở đầu trang Kết nối → Teams. |
| Thẻ báo Harness không có mô hình | Mở cuộc trò chuyện **Microsoft Teams** của dự án trong Harness và gửi một tin nhắn với một mô hình. |
| Chạy được ở một kênh nhưng không ở kênh riêng tư | Microsoft không hỗ trợ outgoing webhook trong kênh riêng tư, còn kênh chia sẻ thì chưa có tài liệu; hãy dùng kênh thường. |
