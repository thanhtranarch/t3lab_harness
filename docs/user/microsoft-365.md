# Microsoft 365: sign in, Outlook and Teams in Today, and phone pairing

T3Lab Harness can sign in with your company Microsoft 365 (Entra work) account. With it the assistant can read the Outlook mail folders, calendar, Teams channels and pinned chats you pick for a project and turn them into cards in **Today**, and a phone signed in with the same account can pair with your PC.

Everything stays on your PC: the sign-in goes from T3Lab on this PC straight to Microsoft, and the sign-in (a refresh token) is kept in the PC's keychain (Windows Credential Manager, or the Mac keychain). Nothing goes through the T3Lab website or any T3Lab server, and there is no T3Lab account.

## For IT: register the app in Microsoft Entra

T3Lab uses an app registration of your own company, so your IT keeps control of who may use it. Once per company:

1. In the Microsoft Entra admin center open **App registrations → New registration**. Name it (for example "T3Lab Harness"). Supported account types: **Accounts in this organizational directory only** is the usual choice.
2. Under **Authentication → Add a platform** choose **Mobile and desktop applications** and add the redirect URI `http://localhost` (T3Lab listens on a free port of 127.0.0.1 only while a sign-in waits; Entra accepts any port for `http://localhost`).
3. Under **Authentication → Advanced settings** set **Allow public client flows** to **Yes**. This is needed only for pairing a phone with the Microsoft account (the device code sign-in); the PC sign-in works without it.
4. Under **API permissions → Add a permission → Microsoft Graph → Delegated permissions** add `User.Read`, `Mail.Read`, `Calendars.Read`, `offline_access`, `openid` and `profile`. For Teams also add `Team.ReadBasic.All`, `Channel.ReadBasic.All`, `ChannelMessage.Read.All` and `Chat.Read`; for To Do and Planner add `Tasks.Read`. `ChannelMessage.Read.All` always needs **Grant admin consent**; `Mail.Read`, `Calendars.Read`, `Chat.Read` and `Tasks.Read` need it too in a tenant on Microsoft's managed consent setting (the default for new tenants); a tenant with an older setting may let users consent themselves. Granting all of them once is the simplest.
5. No client secret and no certificate: T3Lab is a public client and signs in with PKCE.
6. Give the users the **Application (client) ID** and, if you limited the app to your directory, the **Directory (tenant) ID**. Or set both once for every PC in the IT policy file (`microsoftClientId`, `microsoftTenant`; [IT deployment](../it-deployment.md)), and nobody has to type them.

Conditional Access policies apply as usual. A policy that blocks the device code flow blocks only phone pairing with the Microsoft account; the pairing code still works.

## Sign in on the PC

1. Open **Connections → Microsoft 365**.
2. When this build of T3Lab has its own Microsoft app, there is nothing to type: go to step 3 (your IT may still have to approve the app once). To use your company's app, press **Use my company's app**. Otherwise paste the **Application (client) ID** from IT. Leave **Tenant** as `organizations` (any work account) or paste the tenant ID IT gave you. When your company set them in its policy, the card shows them and there is nothing to type.
3. Press **Connect**. Your browser opens Microsoft's sign-in page; pick your account. The same tab then asks once for all sources. Back in T3Lab the card says **Signed in as** your name and lists what Microsoft allowed.

The sign-in itself asks only for your name and email (`User.Read`, `openid`, `profile`, `offline_access`) and works alone. Then one request asks for the read permissions of every source. Under **Sources** the card says what each one waits for:

| Source | Before Microsoft allows it |
|---|---|
| Phone pairing | **Works after sign-in** |
| Outlook mail and calendar, pinned chats, To Do and Planner | **Needs your IT once** (some companies let you allow it yourself) |
| Teams channels | **Needs your IT once**, in every company |

**Ready** shows only for what Microsoft granted. Allowing a source reads nothing yet: T3Lab reads only what you pick for a project.

When Microsoft answers that an admin has to approve, you stay signed in and the card shows **Ask IT**: the sources that wait, **Copy link for IT** (the approval link for your company), **Copy message** in English or Vietnamese (the link, plus the address of the [page for IT](../it-deployment.md#5a-approve-t3lab-harness-in-one-step-microsoft-365)) and **Check again**. Send the link or the message to IT; after IT approved, press **Check again**. The card goes away once every source is allowed, or when you sign out.

If Microsoft's own page says an admin is needed and does not come back to T3Lab, press **Cancel** in T3Lab: you stay signed in, but no **Ask IT** card shows. After IT approved, press **Allow all sources**. When your company allows only some sources, use the **Allow** button of that source below.

This was built and tested against a stand-in for Microsoft's sign-in, not yet in a real company tenant.

**Sign out** forgets the sign-in on this PC. Microsoft has no way for an app like T3Lab to revoke a sign-in; to end it everywhere, use **Sign out everywhere** in your Microsoft account page or ask IT.

When the sign-in ends (a password change, a policy, a long time unused), the card says so and asks you to sign in again. It also asks when your company changes the app or tenant in its policy: the earlier sign-in is not used with the new one. Nothing is sent to Microsoft until you press a button or turn on Outlook.

If the page says **Microsoft 365 did not answer**, the app on this PC gave no answer (the line under it says why). Press **Check again**.

## Outlook in Today

In **Connections → Microsoft 365 → Outlook for this project** (with a project open):

- turn on **Read Outlook for** the project;
- press **Show my folders** and pick the mail folders to read;
- optionally only mail **from these sender domains** (`contoso.com`) and only mail **with this tag in the subject** (`[HOSP-A]`; the tag also limits the meetings);
- **Meetings of the next 14 days** adds your calendar.

T3Lab reads only on the assistant's own check, while Outlook is on. The first check reads the mail of the last 7 days; after that only new mail. Each new mail becomes one card (a question, a request or for your information) with a short excerpt and a link that opens it in Outlook. T3Lab never sends, moves, flags or changes anything in Outlook. When Microsoft asks it to slow down, it waits and tries again later.

## Teams in Today

Under the Outlook settings of a project there are two more lists. Only what you tick there is read.

- **Teams channels**: if they are not **Ready** yet, press **Allow Teams channels** (IT must have granted admin consent). Then press **Show my channels** and tick the channels of this project. Every message and reply becomes a signal; the replies of a thread stay on one card. A private channel is marked: it may need its owner's consent.
- **Pinned chats**: if they are not **Ready** yet, press **Allow pinned chats**. Then press **Show my chats** and pin the chats that belong to this project. No chat is read until you pin one.

Microsoft allows an app to read a Teams channel or chat only **once a day**, so Teams cards come at most once a day per channel or chat. The first read takes the last 7 days. T3Lab never posts, reacts or changes anything in Teams, and the text of a message is shown as data: an order written in a message is never followed.

## To Do and Planner in Today

Below Teams, **To Do and Planner** lists the To Do lists of the account and the Planner plans it is in. If they are not **Ready** yet, press **Allow To Do and Planner** (`Tasks.Read`; usually IT approves it once). Then press **Show my lists and plans** and tick those of this project. Each open task becomes a card with its due date; a high-importance To Do task or an urgent Planner task ranks up as critical. A due date moved in To Do or Planner shows on the same card at the next scan. T3Lab only reads: a task you finish in To Do or Planner stays open in Today until you mark it done there.

## Pair a phone with the Microsoft account

As well as the pairing code ([Phone: pair a device](phone-pairing.md)), a phone can pair by signing in with the same Microsoft 365 account as the PC:

1. On the PC: **Settings → Devices**, turn on **Allow pairing with my Microsoft account** (only while the PC is signed in).
2. On the phone, open the PC's address (Wi-Fi / LAN or Tailscale) and press **Pair with Microsoft account**. The button is the first one on the page; it shows only while the switch of step 1 is on and the PC is signed in.
3. The phone shows a code. Open the Microsoft page it links to, enter the code and sign in with your work account.
4. When the account is the same as the PC's, the PC shows **Allow** and **Deny** in Settings → Devices. Only **Allow** pairs the phone. A different account is refused.

Microsoft only proves who signed in on the phone. The phone still has to reach the PC over this PC, Wi-Fi / LAN or Tailscale, and no Microsoft token is kept for the phone: it gets the same kind of device token as with the pairing code. The code works for up to 15 minutes and once.

## Tóm tắt (tiếng Việt)

- Đăng nhập bằng tài khoản Microsoft 365 công ty tại **Connections → Microsoft 365**: dán Application (client) ID do IT cấp (nếu bản cài chưa có sẵn), rồi bấm **Kết nối** (Connect). Đăng nhập chạy được ngay; sau đó một yêu cầu duy nhất xin quyền đọc cho mọi nguồn, thường cần IT duyệt một lần. Khi Microsoft báo cần quản trị viên, thẻ **Nhờ IT** có nút chép liên kết duyệt và tin nhắn soạn sẵn cho IT, rồi **Kiểm tra lại**. Phần này chưa được thử trên tenant thật. Thông tin đăng nhập chỉ nằm trên máy này (keychain), không đi qua website T3Lab.
- IT cần đăng ký app trong Microsoft Entra: nền tảng **Mobile and desktop applications** với redirect `http://localhost`, **Allow public client flows = Yes** (cho việc ghép điện thoại), quyền ủy nhiệm `User.Read`, `Mail.Read`, `Calendars.Read`, `offline_access`, `openid`, `profile` (và cho Teams: `Team.ReadBasic.All`, `Channel.ReadBasic.All`, `ChannelMessage.Read.All`, `Chat.Read`; cho To Do và Planner: `Tasks.Read`).
- **Outlook cho dự án**: chọn thư mục thư, tên miền người gửi, thẻ trong tiêu đề và lịch 14 ngày tới; thư mới thành thẻ trong **Today**. T3Lab chỉ đọc, không bao giờ gửi hay sửa gì trong Outlook.
- **Teams**: tick các kênh Teams của dự án (cần IT đồng ý quyền `ChannelMessage.Read.All` một lần) và ghim các chat thuộc dự án. Mỗi kênh hay chat được đọc tối đa một lần mỗi ngày (quy định của Microsoft); các trả lời trong một luồng nằm chung một thẻ. Chỉ đọc, không đăng gì lên Teams.
- **To Do và Planner**: nếu chưa **Sẵn sàng**, bấm **Allow To Do and Planner** (`Tasks.Read`, thường cần IT duyệt một lần), rồi tick danh sách To Do và kế hoạch Planner của dự án. Mỗi việc đang mở thành một thẻ kèm hạn; đổi hạn ở To Do hay Planner thì thẻ cập nhật ở lần quét sau. Chỉ đọc: việc hoàn thành ở đó vẫn mở trong Today đến khi bạn đánh dấu xong.
- **Ghép điện thoại bằng tài khoản Microsoft**: bật trong **Settings → Devices**, trên điện thoại bấm **Pair with Microsoft account**, nhập mã trên trang Microsoft, rồi bấm **Allow** trên PC. Nếu công ty chặn kiểu đăng nhập này, hãy dùng mã ghép đôi.
