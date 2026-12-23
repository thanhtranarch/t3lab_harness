# Add a model: API keys, local servers and cloud accounts

**Connections → AI services → Providers and apps** is where you tell T3Lab Harness which models it may use. The models are not typed in by hand: each provider lists its own models when you check the connection, and you pick one in the chat.

## Three kinds of provider

The list has one line for each account or app, grouped by vendor (Claude, OpenAI, Google, DeepSeek and so on). Double-click a line, or press its arrow, to open its settings. There are three kinds of provider:

| Kind | What it is |
|---|---|
| **API keys** | Anthropic Claude, OpenAI, Gemini API and DeepSeek. You paste an API key. |
| **Local and own servers** | A model server on this PC or in your office: Ollama, LM Studio, llama.cpp, vLLM, a company gateway. |
| **Cloud accounts** | Amazon Bedrock, Google Vertex AI and Azure OpenAI, with your own cloud credentials. |

Use **Add** (under the list) to add a model server or a cloud account.

## An API key (Claude, OpenAI, Gemini, DeepSeek)

1. Open Connections → AI services → Providers and apps and open the provider's line.
2. Press **Get a key** to open the provider's key page. Keys are paid per use on the provider's own account.
3. Paste the key and press **Save** (at least 8 characters). The provider shows as connected at once, with its models listed from the provider's API. No restart is needed.
4. **Replace key** and **Remove** are there later.

Where the key is kept: in the desktop app it is saved in the Windows Credential Manager and given to the Core at start. The web app connected to T3Lab on this PC keeps it there too. In a browser without that connection there is no keychain, so the key stays in the Core's memory until the Core stops. The app can never show a key again.

**Signing in with a Claude, ChatGPT or Google account is not offered here.** Claude and ChatGPT plans are used through their own programs, see [Agents](agents.md). Google's terms do not allow its account sign-in in other software, so Gemini here uses an API key from Google AI Studio.

## A local or own server

Press **Add → Add a model server**.

- **Name** and **Address**: any server that speaks the OpenAI API. The address is the base URL, usually ending in `/v1`. The models are read from `GET /models`.
- **Where it runs**: by default T3Lab reads this from the address. A server on this PC or in the office network counts as **local** (prompts stay inside the office). Anything else counts as **cloud** (prompts leave the office). You can change it to "Office network (local)" or "Cloud" yourself.
- **Key (optional)**: leave it empty if the server needs none.
- **Test** calls the server once, only when you press it. **Add server** saves it.

Ollama on this PC is found by itself. LM Studio is added here, or with **Find local servers** below.

### Find local servers

Press **Add → Find local servers**, then **Find**. T3Lab looks for Ollama (port 11434), LM Studio (1234), llama.cpp (8080) and vLLM (8000) on this PC, and lists each server that answers with its models: which are loaded now, their context and the GPU memory they use. A server that is already connected says **Connected**; **Add** adds the others. Nothing is checked until you press Find, only `127.0.0.1` is asked, and nothing is added by itself. A server on another port or another PC is added with **Add a model server**.

### Queue

Local servers take requests in turns: chats first, then agents, then background jobs. For each local server you can set how many requests run **at once**, from 1 to 16 (the default is 1). The panel shows how many are running and waiting.

## A cloud account

Press **Add → Add a cloud account**, choose Amazon Bedrock, Google Vertex AI or Azure OpenAI and fill in the fields (for example AWS region and keys, Google project and service account, Azure tenant and resource). The credentials are saved in the Windows Credential Manager; enter them again when you change the connection. After a change, press **Restart Core**: this stops active runs.

## Fallback

For each account you can set **Fallback**: up to 4 other accounts (each with a model) that the request goes to, in order, when this account does not answer, answers with a "try again" error, or is busy. You can also set how many seconds a request may wait in the queue before the next one is tried (1 to 600; empty means wait as long as it takes). A request that has already started is never moved.

If the list goes from a local server to a cloud account, the chat asks you the first time: "Send this chat to the cloud? It leaves this PC." Without your yes the request fails. You can allow it for a whole project, and take that back under **Cloud fallback allowed for every chat of** (button **Forget**).

## Check the connection

**Check connection** tests one account; **Check all** tests every one. The panel shows when it was last checked. Every account is also checked when the page opens, and every 2 minutes while it is on screen.

## Sign in with ChatGPT (off for now)

Under **Connections → AI services → Providers and apps** there is an entry **Sign in with ChatGPT**. It would let you use your own ChatGPT plan (Plus or Pro) as a model in your chats here, through OpenAI's own sign-in page, instead of an OpenAI API key.

**It is switched off.** It stays off until T3Lab registers the app with OpenAI and puts OpenAI's client id into the app (after the open-source release). Until then the entry is greyed out with a short note, and nothing in it contacts OpenAI. To use a ChatGPT plan today, use **Your Codex** (see [Agents](agents.md)), or add an OpenAI API key.

When it is on:

- Press **Sign in with ChatGPT**. The first time, a notice says that your ChatGPT plan pays for this use and that its limits and terms apply. Press **Accept and sign in**.
- Your browser opens OpenAI's page. Sign in there and allow the app. T3Lab never sees your password.
- The account **Your ChatGPT plan** appears in the provider list with the models your plan offers (the list comes from OpenAI; T3Lab names no model).
- The sign-in is kept in Windows Credential Manager. **Sign out** ends it here and at OpenAI.
- The plan is used **only in chats you start**. Scheduled checks, background work (summaries, reviews, evaluations) and other runs without a person cannot use it; pick an API key account for those.
- When the plan's limit for this app is reached, the panel says so; **Manage usage** opens your ChatGPT settings.
- T3Lab can turn the feature off remotely if OpenAI's terms change, and an IT policy can turn it off (`cloudProviders` without `chatgpt-plan`).

## IT policy

An IT policy can turn off cloud providers or allow only some of them, and can turn off cloud fallback. The panel then says so. See [docs/it-deployment.md](../it-deployment.md).

## Not tested here

This page is written from the code. It was not checked against real Bedrock, Vertex AI or Azure accounts.
