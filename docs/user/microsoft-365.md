# Microsoft 365: sign in, Outlook in Today, and phone pairing

T3Lab Harness can sign in with your company Microsoft 365 (Entra work) account. With it the assistant can read the Outlook mail folders and calendar you pick for a project and turn them into cards in **Today**, and a phone signed in with the same account can pair with your PC.

Everything stays on your PC: the sign-in goes from T3Lab on this PC straight to Microsoft, and the sign-in (a refresh token) is kept in the PC's keychain (Windows Credential Manager, or the Mac keychain). Nothing goes through the T3Lab website or any T3Lab server, and there is no T3Lab account.

## For IT: register the app in Microsoft Entra

T3Lab uses an app registration of your own company, so your IT keeps control of who may use it. Once per company:

1. In the Microsoft Entra admin center open **App registrations → New registration**. Name it (for example "T3Lab Harness"). Supported account types: **Accounts in this organizational directory only** is the usual choice.
2. Under **Authentication → Add a platform** choose **Mobile and desktop applications** and add the redirect URI `http://localhost` (T3Lab listens on a free port of 127.0.0.1 only while a sign-in waits; Entra accepts any port for `http://localhost`).
3. Under **Authentication → Advanced settings** set **Allow public client flows** to **Yes**. This is needed only for pairing a phone with the Microsoft account (the device code sign-in); the PC sign-in works without it.
4. Under **API permissions → Add a permission → Microsoft Graph → Delegated permissions** add `User.Read`, `Mail.Read`, `Calendars.Read`, `offline_access`, `openid` and `profile`. Grant admin consent if your company does not let users consent themselves.
5. No client secret and no certificate: T3Lab is a public client and signs in with PKCE.
6. Give the users the **Application (client) ID** and, if you limited the app to your directory, the **Directory (tenant) ID**.

Conditional Access policies apply as usual. A policy that blocks the device code flow blocks only phone pairing with the Microsoft account; the pairing code still works.

## Sign in on the PC

1. Open **Connections → Microsoft 365**.
2. Paste the **Application (client) ID** from IT. Leave **Tenant** as `organizations` (any work account) or paste the tenant ID IT gave you.
3. Press **Sign in**. Your browser opens Microsoft's sign-in page; sign in and accept. Back in T3Lab the card says **Signed in as** your name and lists what Microsoft allowed.

The first sign-in asks only for your name and email (`User.Read`, `openid`, `profile`, `offline_access`). Mail and calendar are asked for later, when you turn on Outlook for a project (**Allow mail and calendar**).

**Sign out** forgets the sign-in on this PC. Microsoft has no way for an app like T3Lab to revoke a sign-in; to end it everywhere, use **Sign out everywhere** in your Microsoft account page or ask IT.

When the sign-in ends (a password change, a policy, a long time unused), the card says so and asks you to sign in again. Nothing is sent to Microsoft until you press a button or turn on Outlook.

## Outlook in Today

In **Connections → Microsoft 365 → Outlook for this project** (with a project open):

- turn on **Read Outlook for** the project;
- press **Show my folders** and pick the mail folders to read;
- optionally only mail **from these sender domains** (`contoso.com`) and only mail **with this tag in the subject** (`[HOSP-A]`; the tag also limits the meetings);
- **Meetings of the next 14 days** adds your calendar.

T3Lab reads only on the assistant's own check, while Outlook is on. The first check reads the mail of the last 7 days; after that only new mail. Each new mail becomes one card (a question, a request or for your information) with a short excerpt and a link that opens it in Outlook. T3Lab never sends, moves, flags or changes anything in Outlook. When Microsoft asks it to slow down, it waits and tries again later.

## Pair a phone with the Microsoft account

As well as the pairing code ([Phone: pair a device](phone-pairing.md)), a phone can pair by signing in with the same Microsoft 365 account as the PC:

1. On the PC: **Settings → Devices**, turn on **Allow pairing with my Microsoft account** (only while the PC is signed in).
2. On the phone, open the PC's address (Wi-Fi / LAN or Tailscale) and press **Pair with Microsoft account**.
3. The phone shows a code. Open the Microsoft page it links to, enter the code and sign in with your work account.
4. When the account is the same as the PC's, the PC shows **Allow** and **Deny** in Settings → Devices. Only **Allow** pairs the phone. A different account is refused.

Microsoft only proves who signed in on the phone. The phone still has to reach the PC over this PC, Wi-Fi / LAN or Tailscale, and no Microsoft token is kept for the phone: it gets the same kind of device token as with the pairing code. The code works for up to 15 minutes and once.

## Tóm tắt (tiếng Việt)

- Đăng nhập bằng tài khoản Microsoft 365 công ty tại **Connections → Microsoft 365**: dán Application (client) ID do IT cấp, rồi bấm **Sign in**. Thông tin đăng nhập chỉ nằm trên máy này (keychain), không đi qua website T3Lab.
- IT cần đăng ký app trong Microsoft Entra: nền tảng **Mobile and desktop applications** với redirect `http://localhost`, **Allow public client flows = Yes** (cho việc ghép điện thoại), quyền ủy nhiệm `User.Read`, `Mail.Read`, `Calendars.Read`, `offline_access`, `openid`, `profile`.
- **Outlook cho dự án**: chọn thư mục thư, tên miền người gửi, thẻ trong tiêu đề và lịch 14 ngày tới; thư mới thành thẻ trong **Today**. T3Lab chỉ đọc, không bao giờ gửi hay sửa gì trong Outlook.
- **Ghép điện thoại bằng tài khoản Microsoft**: bật trong **Settings → Devices**, trên điện thoại bấm **Pair with Microsoft account**, nhập mã trên trang Microsoft, rồi bấm **Allow** trên PC. Nếu công ty chặn kiểu đăng nhập này, hãy dùng mã ghép đôi.
