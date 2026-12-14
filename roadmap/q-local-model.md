# Appendix Q — free local model

Written 2026-12-12, updated the same day (owner: no extra app to install; packs at first run,
like a game's resource packs; laptops with integrated graphics only). Status: plan only, nothing
built. Cards LM01–LM28 (Q.8), owner questions QLM1–QLM12 (Q.9). Self-improving loop like Hermes Agent: Q.7.1. Model slots (one small model per
function) and the Vision pack for OCR: Q.4.3. Rust in the right places for the local model: Appendix O, O.9. Cards are listed in [tasks.md](tasks.md).

**Read this first.** Model names, licences, sizes and speeds in this file come from the writer's
memory, not from a test on a T3Lab laptop. Every number is marked **(estimate)** or
**(to measure)**. The list of models must be checked again on the day of the build (LM01). The
app never has a model id in its code (CLAUDE.md): it lists models from the local server at run
time. The names here are only advice shown to the user, kept in a data file that can change
without a release (LM04).

## Tóm tắt (tiếng Việt)

- **Mục tiêu:** chạy một model AI **miễn phí, offline** ngay trên laptop 32 GB RAM, gọi được
  tool MCP (Revit, AutoCAD …), hiểu tiếng Việt và tiếng Anh.
- **Đã có sẵn:** Harness đã nối được Ollama, LM Studio, llama.cpp; đã có Auto model (ưu tiên
  model local vì miễn phí, tự chuyển lên model mạnh hơn khi model nhỏ làm sai), fallback có hỏi
  ý kiến trước khi gửi lên cloud, bộ eval BIM (`pnpm eval:bim`), recipe chạy lại không cần model.
- **Còn thiếu:** cài và tải model bằng một nút, xem RAM còn trống (Revit dùng 8–16 GB), giữ
  model trong RAM, ép output đúng JSON schema, và đường xuất dữ liệu để train.
- **Đề xuất (cập nhật):** **không bắt người dùng cài thêm app**. Model chạy ngay trong
  knowledge worker (Python, cài theo nhu cầu bằng `uv`, giống model embedding hiện có trong
  `localEmbed.ts`). Ollama / LM Studio vẫn dùng được nếu máy đã có (Q.4).
- **Tải theo gói (giống game):** ở bước "AI" của màn hình cài đặt ban đầu, Harness đo máy rồi đề
  xuất gói. Gói **Starter** (~3 GB: runtime + model 4B + embedding) tải trước, xong là chat được
  ngay. Gói **Standard** (8B, ~5 GB) và **Pro** (MoE 20–30B, 12–18 GB) tải nền sau, tự dừng /
  tiếp tục, có thể lấy từ thư mục chung của công ty thay vì Internet (Q.4.2).
- **Laptop chỉ có iGPU** (ví dụ Intel Core Ultra, Arc iGPU): vẫn chạy được; tốc độ phụ thuộc
  băng thông RAM. Model 4B làm router, 8B hoặc MoE nhỏ làm việc chính. NPU chưa dùng.
  Máy có GPU 8 GB: 8B chạy hết trên GPU. Máy 64 GB hoặc Mac: **30B MoE**.
- **Gemini:** Gemini Nano không phải open weights, không đưa vào app được. Bản mở tương đương
  là **Gemma 3 / Gemma 3n** (licence Gemma, QLM4). Gemini Flash-Lite free tier dùng được qua
  provider `gemini` có sẵn, nhưng là cloud, không offline (Q.5).
- **Thực tế:** model nhỏ **không thay được** model cloud cho việc lập kế hoạch khó. Nó làm tốt
  việc đơn giản: phân loại, tóm tắt, truy vấn chỉ đọc, điền tham số cho recipe. Việc khó vẫn
  chuyển lên cloud (nếu được phép) hoặc hỏi người dùng.
- **Train:** làm sau cùng. Trước hết đo bằng eval, rồi cải thiện không cần train (ít tool hơn,
  ép schema, ví dụ từ recipe, RAG). Chỉ fine-tune (QLoRA, model ≤ 8B) khi eval cho thấy cần.
  Train trên **CPU laptop là không thực tế**; cần GPU (Colab / Kaggle miễn phí, hoặc Mac).
- **Cần owner trả lời:** máy của các team thật sự là gì (QLM1), có cho dùng dữ liệu chat để
  train không (QLM3), chính sách licence (QLM4).

## Q.1 Goal and constraints

| Constraint | What it means |
|---|---|
| Free | Open weights with a licence that allows commercial use. No paid service (QX1: no money). |
| Offline | Works with no internet after the first download. Project data stays on the PC. |
| Laptop, 32 GB RAM | Often no GPU, or integrated graphics, or 6–8 GB VRAM. Some Apple Silicon. |
| Revit runs too | Revit takes 8–16 GB by itself. The model gets what is left, not 32 GB. |
| Tool calling | The agent calls MCP tools. A wrong tool call is worse than a slow answer. |
| Languages | Vietnamese and English, in the same chat. |
| No admin, no signing | Install per user (Appendix G); we ship no signed binary (QX1). |

Licences of the candidate families. **All from memory: read the licence file of the exact
model on the day of the build (LM01).**

| Family | Licence (as remembered) | Commercial use | Note |
|---|---|---|---|
| Qwen3 (Alibaba) | Apache-2.0 | Yes | Older Qwen 2.5 had some sizes under a custom "Qwen licence": check per size |
| gpt-oss (OpenAI) | Apache-2.0 | Yes | Has a short usage policy next to the licence: read it |
| Phi-4 family (Microsoft) | MIT | Yes | |
| Mistral Small 3.x | Apache-2.0 | Yes | Some other Mistral models are research-only: check the exact model |
| IBM Granite 3 / 4 | Apache-2.0 | Yes | |
| Gemma 3 (Google) | Gemma Terms of Use (custom) | Yes, with a prohibited-use policy that passes on to users | Not an OSI licence; owner decides (QLM4) |
| Llama 3.x / 4 (Meta) | Llama Community License (custom) | Yes, with an acceptable-use policy and naming rules | Not an OSI licence; owner decides (QLM4) |

Default policy until QLM4 is answered: **only Apache-2.0 and MIT models are recommended** by
the app. The user can still run any model they installed.

## Q.2 What exists today, and the gaps

| Piece | Where | State |
|---|---|---|
| Provider kinds `ollama`, `openai-compatible` | `packages/protocol/src/provider.ts` (`ProviderKind`) | Done |
| One adapter for Ollama, LM Studio, llama.cpp, vLLM | `apps/core/src/providers/openaiCompatible.ts` | Done: chat, tools, embeddings |
| Ollama account by default at `127.0.0.1:11434` | `apps/core/src/providers/registry.ts`, `apps/core/src/config.ts` (`T3_OLLAMA_URL`) | Done |
| "Find local servers" (ports 11434, 1234, 8080, 8000) | `apps/core/src/providers/discover.ts`, `LOCAL_SERVER_PORTS` in `packages/protocol/src/servers.ts` | Done: lists installed and loaded models, size, VRAM |
| Real context window of a loaded model | `openaiCompatible.ts` (Ollama `/api/ps`, `/api/show`; LM Studio `/api/v1/models`), `packages/protocol/src/limits.ts` (Ollama default 4,096) | Done: read only |
| Auto model: cheapest good-enough model, local first, moves up when the model fails | `packages/protocol/src/autoModel.ts` (`priceRank`, `AutoEscalationSchema`), `apps/core/src/agents/{autoModel,cascade}.ts` | Done |
| Router by task tag from eval scores | `packages/protocol/src/routing.ts` | Done |
| Fallback local → cloud only with consent; IT policy can forbid cloud | `packages/protocol/src/fallback.ts`, `apps/core/src/providers/fallback.ts`, `packages/protocol/src/itPolicy.ts` | Done |
| Weak model: every write is previewed and asked | `packages/protocol/src/weakModels.ts` | Done (off until the user sets a threshold) |
| One request at a time per local account | `apps/core/src/providers/queue.ts` | Done |
| Tools on demand (290 tools ≈ 73K tokens → a small core set) | `packages/protocol/src/toolLoading.ts`, `narrowTools` in `autoModel.ts` | Done |
| BIM eval set, 100 items in 10 groups, checked by code | `evals/bim/*.json`, `apps/core/src/evals/bim.ts`, `pnpm eval:bim` | Done; **`evals/bim/RESULTS.md` has no runs yet** |
| Scenario evals (whole task with approval) | `apps/core/src/evals/scenario.ts`, `evals/bim/scenarios/` | Done |
| Profile optimizer, post-run learning review | `apps/core/src/improve/`, `packages/protocol/src/{improve,learning}.ts` | Done (changes instructions and settings, not weights) |
| Recipes: a saved script runs again with no model | `apps/core/src/recipes/service.ts`, `packages/protocol/src/recipes.ts` | Done (BH03–BH05) |
| Local embeddings (multilingual-e5-small, ONNX), knowledge search, rerank | `apps/core/src/knowledge/` | Done: RAG works offline already |

Gaps (what this plan adds):

| # | Gap | Card |
|---|---|---|
| G1 | No measured row for any local model on a T3Lab laptop | LM01, LM02 |
| G2 | The user must install Ollama and type `ollama pull` by hand | LM03, LM04 |
| G3 | Ollama loads with 4,096 tokens of context; the Harness only reads this, it cannot raise it | LM05 |
| G4 | No warm-up, no keep-loaded, no unload when Revit needs the RAM | LM05, LM06 |
| G5 | The Harness does not know free RAM or VRAM, so it cannot advise a model size | LM04, LM06 |
| G6 | `jsonSchemaOutput` is false for local models and `toolChoice` is only `auto` or `none`: no constrained output | LM07 |
| G7 | No "local first" preset: the user must build the Auto pool by hand | LM08 |
| G8 | No few-shot from recipes for a small model | LM09 |
| G9 | No export of approved runs as training data, no consent switch | LM10, LM11 |
| G10 | No way to ship a tuned model to the teams | LM13 |

## Q.3 Hardware tiers and candidate models

RAM budget on a 32 GB laptop **(estimate; measure in LM02)**:

| Use | RAM |
|---|---|
| Windows, browser, Teams | 5–7 GB |
| Revit with a mid-size model | 8–16 GB |
| Harness (Core, WebView, knowledge worker) | about 1–1.5 GB |
| **Left for the model** | **about 8–18 GB** |

**Laptops with integrated graphics only** (for example an Intel Core Ultra 200H laptop with Arc
graphics, or an AMD Ryzen AI laptop). The graphics share the system RAM, so the speed of
writing depends on **memory bandwidth**, not on the GPU. These laptops are tier A. The iGPU
helps mostly with reading the prompt, through Vulkan (llama.cpp) or DirectML (ONNX Runtime);
check which one is faster in LM02. The NPU is not used: few LLM runtimes support it today, and
a 10–15 TOPS NPU is not a Copilot+ PC, so Windows' own small model (Phi Silica) is not there
either. Check again in LM01.

So a model that "fits in 32 GB" on paper does not fit next to Revit. The plan uses the free
RAM at the moment of loading, not the installed RAM (LM06).

Size rule of thumb **(estimate)**: a GGUF file at Q4_K_M is about 0.6 GB per billion
parameters. Add 1–3 GB for a 16K context. Use Q4_K_M by default; Q5 or Q6 only when RAM is
clearly free; never below Q4 for tool calling.

| Tier | Machine | Main model (class) | Quant | RAM / VRAM use (estimate) | Speed (estimate, to measure) | Context to load | Router / fallback |
|---|---|---|---|---|---|---|---|
| A | 32 GB RAM, CPU only or integrated graphics | **20B-class MoE** (few active parameters) when ≥ 18 GB is free; **8B dense** when less | Q4_K_M | 12–14 GB (20B) or 5–6 GB (8B) | 5–15 tokens/s output; reading the prompt 30–150 tokens/s | 8K–16K | 4B dense, about 3 GB |
| B | 32 GB RAM + 6–8 GB VRAM | **8B dense fully on the GPU**; or 20B-class MoE split GPU + CPU | Q4_K_M | 5–6 GB VRAM (8B); 20B: about 7 GB VRAM + 6 GB RAM | 30–60 tokens/s (8B on GPU); 10–25 (split) | 16K | 4B on CPU |
| C | 64 GB RAM, or Apple Silicon 36–64 GB unified | **30B-class MoE** | Q4_K_M (Q5 on 64 GB) | 18–22 GB | 15–40 tokens/s on Apple Silicon; 8–15 on a 64 GB CPU | 32K | 8B |

Why MoE on a CPU: a mixture-of-experts model keeps all weights in RAM but uses only a few
billion parameters per token, so it writes about as fast as a small model and answers like a
larger one. A dense 14B–24B model on a CPU is too slow for an agent loop (estimate: 2–5 tokens/s).

**The slow part on a CPU is reading the prompt, not writing.** An 8,000-token prompt can take
1–3 minutes at first (estimate). This is why Q.6 (few tools, short prompts, cache reuse) matters
more than the model choice.

Candidates, **checked on 2026-12-14 (LM01)**. Sources: the Ollama library pages
(<https://ollama.com/library/gemma4>, `/qwen3.5`, `/qwen3.6`, `/qwen3.8`, `/gpt-oss`, `/ministral-3`,
`/granite4.2`, `/nemotron-3.5-lightning`, each with `/tags` for file sizes), the Hugging Face model cards
(<https://huggingface.co/Qwen/Qwen3.5-9B>, <https://huggingface.co/Qwen/Qwen3.6-35B-A3B>,
<https://huggingface.co/Qwen/Qwen3.8-27B>, <https://huggingface.co/google/gemma-4-12b-it>) and NVIDIA's
Nemotron page (<https://www.nvidia.com/en-us/ai-data-science/foundation-models/nemotron/llm-info/>).
File sizes are Ollama's Q4-class tag (MXFP4 for gpt-oss, QAT for the Gemma 4 26B row). "Tools" is the
capability tag on the Ollama page. **The models remembered before (Qwen3-30B-A3B, Qwen3-8B, Qwen3-4B,
Gemma 3 / 3n, Phi-4-mini, Mistral Small 3.x) are one or two generations old now**; the library lists
newer ones. Marked **(unverified)** = not confirmed on a page.

| Class | Model (Ollama tag) | Size | Licence | Tools | Notes / still to check |
|---|---|---|---|---|---|
| 35B MoE, 3B active | Qwen3.6 35B-A3B (`qwen3.6:35b-a3b`) | 23–24 GB | Apache-2.0 (HF card) | Yes (tag, card) | Released April 2026; 256K context; Vietnamese **(unverified)**. Newer `qwen3.8` lists only a 27B dense so far. |
| 27B dense | Qwen3.8 27B (`qwen3.8:27b`), Qwen3.6 27B | 17–19 GB | Apache-2.0 (HF card, Qwen3.8 released Aug 2026) | Ollama tag yes; the card does not state it | Needs a GPU of 20 GB or more; too slow on a CPU (estimate). |
| 9B dense | Qwen3.5 9B (`qwen3.5:9b`) | 6.6 GB | Apache-2.0 (HF card) | Yes (card: "excels in tool calling") | 201 languages claimed (card), Vietnamese quality **(unverified)**. Sizes 0.8B / 2B / 4B / 9B / 27B / 35B-A3B / 122B-A10B. |
| 4B dense | Qwen3.5 4B (`qwen3.5:4b`) | 3.3 GB | Apache-2.0 (same family card; the 4B card itself not opened) | Yes (tag) | Router, classify, summarise; constrained JSON **(unverified)**. |
| 20B MoE, ~4B active | gpt-oss 20B (`gpt-oss:20b`) | 14 GB (MXFP4) | Apache-2.0 (Ollama page) | Yes, native | "As little as 16 GB" per Ollama; 128K context; languages not stated, Vietnamese **(unverified)**; needs a recent runtime for its response format. |
| 26B MoE, ~4B active | Gemma 4 26B-A4B (`gemma4:26b-a4b-it-qat`) | 16 GB | Apache-2.0 (the 12B card; the 26B card not opened) | Yes (Ollama text: native function calling; card for 12B: structured tool use) | 35+ languages out of the box, pretraining over 140 (12B card). **Gemma 4 is Apache-2.0, no longer the custom Gemma terms: QLM4 is eased.** |
| 12B dense | Gemma 4 12B (`gemma4:12b`) | 8 GB | Apache-2.0 (HF card) | Yes (card) | 256K context; image input. Also `e2b` / `e4b` for low RAM (4.6 / 6.6 GB). |
| 30B MoE, 3B active | Nemotron 3.5 Lightning (`nemotron-3.5-lightning:30b`) | 19–25 GB | OpenMDW-1.1 (NVIDIA pages, via web search; the HF card was not opened) | Yes (tag) | Released 2026-08-11; 1M context. Licence text **(unverified)**: read before use. |
| 3B / 8B / 14B dense | Ministral 3 (`ministral-3`) | 3.0 / 6.0 / 9.1 GB | **(unverified)** (page does not show it) | Yes (tag) | Tag `instruct-2512` (December 2025). |
| 3B / 8B / 30B | Granite 4.2 (`granite4.2`) | 2.2 / 5.3 / 18 GB | Apache-2.0 (Ollama page) | Yes (tool use listed) | 128K context; Vietnamese **(unverified)**. |
| — | Gemini Nano | Not open weights | — | — | **Not usable**: runs only inside Chrome and Android. |
| — | Vietnamese-tuned community models | Varies | Varies, some non-commercial | Mostly weak | Not re-checked in LM01. Licence first. |

Not re-checked (no page read): Phi-4-mini, Mistral Small 3.x / `mistral-small3.2`, Llama 4, and the many new
2026 entries in the library (qwen4, glm-5.x, deepseek-v4.x, kimi, ornith, lfm3 and others; most are cloud-only
or very large). Tool-calling quality on our tools, Vietnamese quality and tokens/s on a laptop are **not**
known from any page: that is LM02. Third-party blog rankings found by search disagree with each other
(one reports newer Qwen generations calling tools worse than Qwen 2.5), so they were not used.

The advice file `packages/protocol/src/modelAdvice.json` (LM04) is filled from this table and can be
replaced without a release by `<data dir>/local-model/advice.json`.

No winner is named here. LM02 picks one model per tier from measured rows in
`evals/bim/RESULTS.md`, with Vietnamese (`vietnamese.json`) and tool use (`tool-use.json`)
weighted most.

## Q.4 Runtime

| | Ollama | LM Studio | llama.cpp server as our own sidecar |
|---|---|---|---|
| Price, licence | Free, MIT | Free app, closed source; cannot be shipped by us | Free, MIT |
| Already supported | Yes (own kind, default account) | Yes (detected, context read) | Yes (detected as OpenAI-compatible) |
| Install without admin | Per-user installer on Windows (check in LM03) | Per-user | We would ship an **unsigned** exe: antivirus and SmartScreen risk (QX1), and QO2 already said "no sidecar" for Rust |
| Pull a model by API | `POST /api/pull` with progress | Its own CLI / UI | We write the download ourselves |
| Load, unload, keep loaded | `keep_alive`, `/api/ps` | REST, partly | Start and stop the process |
| Set context size | Modelfile `num_ctx` or server setting | UI / REST | Flag `-c` |
| Constrained output | JSON schema in `format` (check on `/v1`) | JSON schema | JSON schema and GBNF grammar: the strongest |
| Ship a tuned model | Modelfile + GGUF, `ollama create` | Import by hand | Copy the GGUF |
| GPU support | CUDA, Metal, some AMD / Intel through Vulkan (check) | Same engines | All backends, we choose the build |

**Update (owner, 2026-12-12): the user must not need to install another app.** So the default
is a **built-in runtime** (Q.4.1). Ollama stays the second choice: when it is already on the PC,
"Find local servers" uses it as today. LM Studio and a user's own llama.cpp stay supported.
A separate llama.cpp sidecar exe is still **not** planned (QX1, QO2).

### Q.4.1 Built-in runtime (default)

The pattern exists: `apps/core/src/knowledge/localEmbed.ts` runs multilingual-e5-small as ONNX
in the Python knowledge worker. The worker is installed on demand by the bundled `uv`, per user,
without admin (docs/architecture.md 2.4). The chat model runs the same way.

| Option | How | For | Check in LM15 |
|---|---|---|---|
| **A (default): llama.cpp through Python** (`llama-cpp-python`) | GGUF files; OpenAI-style chat with tools; JSON schema and GBNF grammar | Every model in Q.3; best constrained output | A prebuilt Windows wheel (CPU and Vulkan) that `uv` can install with no compiler. If none: option B |
| **B: ONNX Runtime GenAI** (`onnxruntime-genai`, DirectML build on Windows) | ONNX model folders | Uses the Intel / AMD iGPU through DirectML; same stack as the embedding model | Which candidate models have ONNX builds; tool-calling support |
| C: in the WebView (WebGPU: WebLLM, transformers.js) | Model runs in the UI | Fallback only | Needs a WebView2 test on Windows (like A04/A13); model list is limited |
| D: WASM in the Core (wllama) | llama.cpp compiled to WASM, CPU only | 1–4B only, slow | Fits QO2, but too slow for an agent |

The worker exposes a small local OpenAI-compatible endpoint (loopback only, random port, token
as for other local calls), so the existing `openaiCompatible.ts` adapter, Auto model, cascade
and queue work unchanged. The account shows as "Built-in (this PC)".

Nothing here is a new unsigned exe: the wheels come from PyPI like the worker's other packages.

How the Harness handles a local model (built-in or Ollama):

| Step | Behaviour |
|---|---|
| Detect | "Find local servers" as today. If there is no Ollama: a card "Set up a free local model" in Settings → Providers. |
| Install | The user presses Install. The Harness opens the official Ollama download (or runs `winget install` if the owner agrees, QLM6). Nothing is installed without a click. IT policy can turn the card off. |
| Advise | Read installed RAM, free RAM, GPU name and VRAM. Show one advised model for this PC from the advice file (LM04) with its size and licence. The user can pick any other model from the live list. |
| Pull | Built-in: model packs (Q.4.2). Ollama: `POST /api/pull`, progress bar, can be stopped and resumed. Check free disk first (a model is 3–20 GB). |
| Context | Ollama's default is 4,096 tokens: too small for an agent. Create a derived model with `num_ctx` set for the tier (`POST /api/create`), so the OpenAI-style `/v1` path gets the right window. |
| Warm | When a chat that uses the local model opens, send an empty request so the model loads before the first message. Show "Loading model… n s". |
| Keep loaded | `keep_alive` of 20–30 minutes while a chat is open (setting). Default 5 minutes otherwise. |
| RAM pressure | Before loading: if free RAM is under model size + 3 GB, do not load; offer the smaller model or cloud. While loaded: if free RAM stays under about 2 GB for a short time, or Revit starts a heavy job, unload (`keep_alive: 0`) and say so in the chat. Never load two models at once on tier A. |
| Queue | Unchanged: one request at a time per local account (`queue.ts`). The router model and the main model must not both run on tier A; use the main model for both or the rule classifier in `routing.ts` (no model call). |

### Q.4.2 Model packs at first run (like a game's resource packs)

Owner request: put the local model into the first-run setup, but do not download everything at
once. Download in packs, like a game: a small pack first so the user can start, bigger packs in
the background later.

| Pack | Contents (estimate) | Size (estimate) | When | Needed for |
|---|---|---|---|---|
| 0. Installer | Harness, Node, `uv`; **no model** | as today | Install | Everything else |
| 1. **Starter** | Python runtime + worker wheels (or reuse the knowledge worker), embedding model (118 MB, exists), **4B chat model** Q4_K_M | about 3 GB | First run, step "AI"; starts at once | Chat, router, summaries, recipe inputs, RAG |
| 2. **Standard** | 8B model Q4_K_M | about 5–6 GB | In the background after Starter; only on an unmetered network; can wait for idle | Read-only tool work, most daily tasks |
| 3. **Pro** (optional) | 20–30B MoE Q4_K_M | 12–18 GB | Only when the probe says the PC has the RAM (tier A with ≥ 18 GB free, B, C); user opt-in | Better tool calling |
| **Vision** (optional) | Small document vision model (about 1B, or a 4B vision-language model) for OCR of tables, title blocks and hard scans | 1–4 GB | After Starter, when the user turns on vision OCR for a knowledge base | OCR step 3 without the cloud (Q.4.3) |
| Add-ons (later) | LoRA adapters per discipline, language or function (from LM12) | 50–300 MB each | When a tuned adapter ships | Better BIM / Vietnamese answers without a new full model |

First-run flow (step "AI" of the first run, DL04):

1. Probe the PC (LM04): RAM, free RAM, iGPU / GPU, VRAM, free disk, metered network.
2. Show three choices: **Free local model** (advised packs for this PC, total size, licence),
   **Cloud account** (as today), **Both** (default: local first, cloud for hard tasks).
3. Start the **Starter** pack. The user goes on with the other setup steps (design apps,
   project) while it downloads. A small progress chip stays in the sidebar.
4. When Starter is done, chat works with the 4B model. Until then the chat uses a cloud
   account if there is one, or shows "Local model: 62 %".
5. Standard (and Pro if chosen) download in the background. When a pack is ready, the advice
   switches to it for new chats; open chats keep their model. Settings → Local model shows
   every pack: installed, size, pause, remove.

Download rules:

| Rule | How |
|---|---|
| Manifest, not code | A pack manifest (JSON: pack id, files, URL, SHA-256, size, licence, min RAM, runtime) next to the `addins.lock.json` style, fetched from the newest release and updatable without an app release. **No model id in code** (CLAUDE.md). |
| Source | Each file from the model's official Hugging Face repository at a pinned commit, as `localEmbed.ts` does. GitHub release assets are limited to about 2 GB per file (check), so they hold only the manifest. Owner choice: QLM9. |
| Resume | HTTP range requests in chunks; a stopped or broken download goes on from the last chunk; SHA-256 check per file; a bad file is downloaded again, never used. |
| Be polite to the network | One pack at a time; bandwidth limit setting; pause on a metered network or battery saver; "download now" button to skip the wait. |
| Disk | Check free disk before each pack; keep 10 GB free; remove a pack with one click. |
| Offline and team copy | A pack can be imported from a zip or from the Team sync folder / a network share (the "offline pack" idea in docs/architecture.md 2.4). IT downloads once, every PC copies over the LAN. |
| IT policy | Policy switches: local model allowed, largest pack allowed, download source (Internet or share only). |
| Licence | Show the licence of each model before the download; Apache-2.0 / MIT by default (QLM4). |

### Q.4.3 Model slots: one small model per function

Owner question (2026-12-12): can small AIs sit in the other functions, to improve each step of
the work? Yes. The knowledge base already has slots for an embedding model, a reranker and a
helper model (`apps/core/src/knowledge/service.ts`, `rewrite.ts`), and the agent already routes
by task tag (`packages/protocol/src/routing.ts`). This plan makes the slots one list.

| Slot | Function | Small model (class, candidates to check in LM01) | Size (estimate) | Today |
|---|---|---|---|---|
| router | Pick the task tag, decide local or cloud | Rules first; 4B with JSON schema for unclear cases | 0 / about 3 GB | Rules in `routing.ts` |
| embed | Knowledge search | multilingual-e5-small (ONNX) | 0.1 GB | ✅ `localEmbed.ts` |
| rerank | Re-order search results | Small reranker (for example Qwen3-Reranker-0.6B, bge-reranker; licence check) | about 0.6 GB | Slot exists; needs an outside server today |
| helper | Query rewrite, chat titles, summaries, compaction, issue and RFI drafts, recipe inputs | Shared 4B (Starter pack) | about 3 GB | Helper slot in knowledge; other jobs use the main model |
| ocr | Plain text in scans | RapidOCR (PaddleOCR models in ONNX) | 0.1 GB | ✅ docs/architecture.md 2.7 |
| vision | Tables, title blocks, hard scans (OCR step 3) | Document VLM about 1B (for example PaddleOCR-VL) or 4B VLM (for example Qwen3-VL 4B); Florence-2 as a very small option | 1–4 GB | Cloud only, opt-in |
| main | Agent that plans and calls the Revit / CAD tools | 8B, or 20–30B MoE (Q.3) | 5–18 GB | Q.3 |
| speech (optional) | Voice commands | Whisper small (MIT) | about 0.5 GB | No (QLM11) |

Not a model: naming checks, clash grouping and simple classification stay **rules and plain
algorithms** first. A model is used only for the cases the rules cannot decide.

Rules for the slots:

1. **One shared 4B for the small jobs.** Each job has its own prompt and JSON schema. Later,
   one LoRA adapter per job (LM18) on the same 4B, switched at run time (check that the runtime
   can switch adapters without a reload, LM15). No zoo of separate models.
2. **One slot manager decides what is in RAM (LM19).** Always loaded: embed + rerank (about
   0.7 GB). On demand: helper, vision, main. On tier A next to Revit, **never vision and main at
   the same time**: unload one, load the other, in order. Background jobs wait for the user's
   chat.
3. **Each slot has its own eval** before it is turned on, and a fallback (rules, cloud, or the
   main model): `spec-lookup.json` for rerank, a new OCR group for vision (LM22), `naming.json`
   for naming help, `tool-use.json` for main.
4. **Each slot is a setting.** The user or IT can point any slot at the built-in runtime,
   Ollama, a server, or a cloud model, as the knowledge settings do today.

What this gives: the main model only plans and calls tools, so its prompts are shorter and a
CPU laptop is faster. The small jobs run in the background on the 4B for free, and no project
data leaves the PC.

## Q.5 Hybrid routing

The pieces exist. This plan adds a preset and a few rules, not a new router.

| Step | Where it runs | Why |
|---|---|---|
| Pick the task tag | Rule classifier in `routing.ts` (no model) | Free, instant |
| Recipe replay | No model at all (`Runner.runRecipe`) | 0 tokens; the best "local model" is no model |
| Fill the inputs of a recipe from a sentence | Local | Small, schema-shaped output |
| Classify, summarise, compact old messages, title a chat, learning review | Local | Cheap, private, runs in the background |
| Read-only questions with 1–3 tool calls (count sheets, list rooms, find a parameter) | Local first | Eval groups `model-data`, `schedules`, `naming` |
| Knowledge and spec lookup with RAG | Local first | The passages are in the prompt |
| Multi-step planning, drawing sets, clash plans, family from a spec, Code Mode scripts | Cloud (when allowed) | Small models fail here; do not pretend |
| Any write to a model | Whichever model, but always preview + approval | `weakModels.ts` makes every write of a low-score model ask |

Rules:

1. **Local first, measured.** A "Local first" preset fills the Auto pool with the advised local
   model plus the user's cloud models. `priceRank` already puts local first; the quality floor
   uses the eval scores from LM02, so a local model that fails a tag is skipped for that tag.
2. **Move up on failure.** Existing cascade: 2 invalid tool calls or 3 turns without progress
   moves to the next model. For local models add one trigger: the model is too slow (first token
   later than a set time), then offer cloud.
3. **Cloud needs consent.** Moving from a local model to a cloud model inside a run must ask the
   same consent as `fallback.ts` (once per chat or always for the project) and obey
   `policyAllowsCloudFallback`. **Check in LM08 that the cascade path does this**, not only the
   fallback path.
4. **Local only mode.** With no cloud account, or when IT policy sets `cloudProviders: "off"`,
   a hard task does not fail silently: the agent says "this task is beyond the local model",
   offers a recipe or asks the user to split the task.
5. **Private projects.** A project can be marked "local only" (already possible by refusing
   consent; make it one visible switch).
6. **Free cloud model.** The `gemini` provider already exists, so a Gemini free-tier key (for
   example a Flash-Lite model, listed at run time) works with no download. It is cloud, not
   offline, with rate limits, and free-tier terms may let the provider use the data to improve
   its products (check the current terms). Use it only for non-confidential work, and show this
   in the provider card.

## Q.6 Better results without training

Do these first. Each is measured on `pnpm eval:bim` before and after.

| Method | What | Exists? |
|---|---|---|
| Fewer tools per turn | Small models get worse with every extra tool. For a local model: at most about 8–12 full tool definitions, picked by the task tag; the rest behind `harness__tools_load` | Mostly (`toolLoading.ts`, `narrowTools`); add a lower budget for small windows (LM09) |
| Simpler schemas | Flat inputs, enums in place of free text, short descriptions, no optional fields the model does not need. A "lean" view of each tool schema for small models | `lean.ts` exists; extend (LM09) |
| Constrained output | Send the JSON schema of the expected answer (`format` / `response_format`) so the server can only write valid JSON. Use it for classification, recipe inputs and structured answers. For tool calls, rely on the runtime's tool template, then validate and send back one clear error | Gap G6 (LM07) |
| Few-shot from recipes | For the task tag, add 1–2 short examples of a correct tool call, taken from the project's approved recipes and from `evals/bim/tool-use.json` style items | Gap (LM09) |
| RAG | Knowledge search with local embeddings and rerank puts the facts in the prompt; add the glossary (`knowledge/glossary.json`) for Vietnamese ↔ English BIM terms | Exists |
| Short, fixed prompt head | Keep the system prompt and tool list the same between turns so the runtime reuses its cache; put changing text last. This cuts the slow prompt read on a CPU | Check order in LM09 |
| No Code Mode for small models | Writing a correct script is hard for a 4B–8B model. Local runs use direct tool calls; Code Mode stays for strong models | Setting per model (LM09) |
| Thinking off for simple steps | Reasoning tokens are slow on a CPU. Off for classify and summarise; low for tool calls | `reasoning` level exists; set in the preset |
| Profile optimizer | `apps/core/src/improve/` already searches instructions and settings against the eval set. Run it with the local model as the profile's model | Exists |

## Q.7 Training and improvement path

Train only when Q.6 is done and the eval rows show a gap that data can close (for example:
wrong tool names, wrong parameter names in Vietnamese requests). Fine-tuning does not fix
missing reasoning.

| Phase | What | Where it runs | Result |
|---|---|---|---|
| 0 | Baseline: eval rows for 3–5 models on real laptops | Team laptops | `evals/bim/RESULTS.md` rows (LM01, LM02) |
| 1 | No-training improvements (Q.6) | Laptop | Same eval, higher score |
| 2 | Data: export approved runs and recipes as training examples | Laptop, per user | A JSONL file the user can read (LM10, LM11) |
| 3 | Hold-out eval: keep `evals/bim` out of the training data; add a "tool-call exactness" group made from real T3Lab tools | Repo | A score that training cannot cheat (LM11) |
| 4 | QLoRA fine-tune of one ≤ 8B model | GPU (see below) | A LoRA adapter + eval rows before and after (LM12) |
| 5 | Merge, convert to GGUF, quantise to Q4_K_M, write an Ollama Modelfile, publish as a GitHub Release file or a team-sync file | Any PC | `ollama create t3lab-…` by one click (LM13) |
| 6 | Repeat on new data only when the eval shows drift; keep the base model as fallback | — | A written loop (LM14) |

Data rules (phase 2):

- **Source.** The stored chat events (requests, tool calls with inputs, results, approvals), not
  the audit rows: the audit log by design never copies tool output. Approved recipes
  (`.t3lab/recipes/*.json`) give clean "request → script / tool calls" pairs.
- **Only good examples.** A run counts when the user approved its change set and did not give a
  thumbs-down or a correction after it. Denied or failed calls can be kept as negative cases
  for the eval, not for training.
- **Consent.** Off by default. Each user turns on "Allow my approved runs to be used to improve
  the local model". A project can be excluded. Nothing leaves the PC by itself: the user
  exports a file and hands it over.
- **Privacy.** Before export: remove person names, emails, file paths, project and client
  names; replace element ids with placeholders; drop long tool outputs. The user sees the file
  before it is shared.
- **Volume.** A useful first set is about 500–2,000 examples (estimate). Four teams will need
  weeks to make that many approved runs. Synthetic examples from the tool schemas can fill in.

Distillation: a strong cloud model's approved runs are the best teacher data. **The terms of
each cloud provider must be checked first**: some forbid using outputs to train a competing
model. This is owner question QLM5; until it is answered, train only on runs made by open
models and on human-written recipes.

Where training can run:

| Place | Realistic? | Note |
|---|---|---|
| 32 GB laptop, CPU only | **No** | Days for a small run; do not plan on it |
| Laptop with 8 GB VRAM | Maybe, for ≤ 4B (QLoRA, 4-bit, short sequences); 8B is tight | Estimate; Unsloth claims low memory use: test |
| Apple Silicon 32–64 GB | Yes for ≤ 8B with MLX-LM | Hours, not days (estimate) |
| Free cloud GPU (Colab, Kaggle: about 16 GB VRAM, time limits) | Yes for ≤ 8B with Unsloth | Data leaves the PC: only scrubbed data, with consent (QLM7) |
| Rented GPU | Works, but costs money | Against QX1 unless the owner changes it |
| An office PC with a 16–24 GB GPU | Best if one exists | QLM1 |

Tools: Unsloth or Axolotl (QLoRA on NVIDIA), MLX-LM (Mac), llama.cpp's convert and quantise
scripts for GGUF. Training scripts live outside the app (a `tools/finetune/` folder or a
separate repository); the app only exports data and installs the result.

### Q.7.1 Self-improving loop, like Hermes Agent

Owner question (2026-12-12): a self-improving plan like Hermes. Hermes Agent (Nous Research,
open source) improves at the **agent layer, not the weights**: memory the agent curates,
skills it writes after a hard task, skills it refines while using them, and search over past
sessions ([docs](https://hermes-agent.nousresearch.com/docs)). Speed-up figures in community
posts have no source; we do not use them.

The Harness already has most of this, with the user in the loop (docs/architecture.md 7.5,
7.6): the learning review after a run proposes one memory and one skill change; memories are
proposed, consolidated and searched; the agent has "Search past chats"; skills have a proposal
path; the optimizer (`apps/core/src/improve/optimizer.ts`) changes the agent profile and keeps
a candidate only if the evals do not get worse; recipes replay work with no model.

| Hermes part | Harness today | Gap, card |
|---|---|---|
| Agent-curated memory, nudges | Proposed memories, Consolidate (7.5) | — |
| Skill created after a hard task | Learning review proposes one skill change (7.6), **off by default** because it is a paid model call | Run it on the free local helper slot, so it can be on (LM23) |
| Skill refined while in use | Only as a new proposal | A run that used skill X and failed or was corrected proposes a **patch to X**, with versions and roll back (LM24) |
| Cross-session recall | "Search past chats" (Hub tool) | — (rerank slot helps, LM20) |
| Know which skills work | None | Scorecard per skill and recipe: uses, success, corrections, last used (LM25) |
| Procedures without a model | Recipes, saved only by hand | Suggest "Save as recipe" when the same code run succeeds twice (LM26) |
| Optimise skills against benchmarks (DSPy / GEPA in Hermes' companion project) | Optimizer for profile settings | Same optimizer for skill text, judged by `evals/bim` (LM27) |
| One user's lesson helps others | Per user | Share accepted skills, memories and recipes through the Team sync folder, after a lead's review (LM28) |
| Weights | Hermes does not retrain | We can: accepted runs feed LM10–LM13 (third layer, last) |

Three layers, cheapest first: (1) memory, skills and recipes (no training, LM23–LM28);
(2) profile and skill optimizer on evals (LM27); (3) LoRA from accepted runs (LM10–LM13, LM18).

Safety stays as it is: nothing a model proposes is used until a person accepts it; the scanner
checks every proposal (tool, PDF and Revit text is data, never instructions); every write to a
model still goes through review before apply and the audit log.

## Q.8 Build cards

In order. Size: S = under a day, M = 1–3 days, L = more. "Files" are the main files touched.

| Id | Title | What | Files | Done when | Size |
|---|---|---|---|---|---|
| LM01 | Re-check the model list | On the build day, check current open models, exact names, licences and tool-calling support against their sources. Update Q.3 | `roadmap/q-local-model.md` | Q.3 table has a source link and a date per row | S |
| LM02 | Baseline eval on real laptops | Run `pnpm eval:bim` and the scenarios on 3–5 candidates per tier, with Revit open; record RAM, first token, tokens/s | `evals/bim/results/*.json`, `evals/bim/RESULTS.md` (generated) | At least 3 models × 2 machines in RESULTS.md; one advised model per tier chosen | M (owner + laptop) |
| LM03 | First-run "AI" step with local model packs | Step "AI" of the first run (DL04) offers Local / Cloud / Both with the advised packs; starts Starter; progress chip in the sidebar; Settings → Local model lists packs; if Ollama is already there, offer it too | `apps/desktop` (WelcomeView, settings), `packages/protocol/src/{servers,itPolicy}.ts`, `apps/core/src/providers/discover.ts` | On a clean Windows PC without admin and without Ollama, first run ends with a working local chat after Starter only | M |
| LM04 | Hardware probe and advice file | Read RAM, free RAM, GPU, VRAM, free disk; a data file maps tier → advised model tag, size, licence, updated without a release; no model id in code | `apps/desktop/src-tauri/src` (probe command), new `packages/protocol/src/localModel.ts`, advice JSON next to `addins.lock.json` style | The card shows one advised model for this PC; test for each tier | M |
| LM05 | Context and warm-up (built-in and Ollama) | Context size for the tier; warm on chat open; keep-loaded setting; for Ollama: `/api/pull`, derived model with `num_ctx` | `apps/core/src/providers/openaiCompatible.ts`, new `apps/core/src/providers/localManage.ts`, `packages/protocol/src/api.ts` | Tests with a fake server: the set context is used; first message has no load wait | M |
| LM06 | RAM guard | Refuse to load when free RAM is too low; unload under pressure; message in the chat; never two models on tier A | `apps/core/src/providers/queue.ts`, `ollamaManage.ts`, Tauri probe | Test: simulated low RAM unloads the model and the run falls back or stops cleanly | M |
| LM07 | Constrained output | `responseSchema` on `ChatRequest`; adapter sends `response_format` / `format`; set `jsonSchemaOutput` from the server; use it for classify, recipe inputs, learning review | `packages/protocol/src/provider.ts`, `apps/core/src/providers/openaiCompatible.ts` | Eval group with 20 JSON answers: 100% parse on the advised 4B model | M |
| LM08 | "Local first" preset and consent check | One click builds the Auto pool (local + cloud); confirm the cascade asks consent before local → cloud; "local only" project switch; "too slow" trigger | `packages/protocol/src/{autoModel,fallback}.ts`, `apps/core/src/agents/{autoModel,cascade}.ts` | Test: cascade to cloud without consent is refused; preset visible in Settings | M |
| LM09 | Small-model profile | Lower tool budget for small windows, lean schemas, 1–2 few-shot examples from recipes per tag, Code Mode off, stable prompt head for cache reuse | `packages/protocol/src/{toolLoading,lean,autoModel}.ts`, `apps/core/src/agents/native.ts`, `apps/core/src/recipes/service.ts` | `tool-use.json` score of the advised 8B model rises against the LM02 row (number written in the PR) | L |
| LM10 | Consent and scrubber | Setting "use my approved runs to improve the local model" (off); scrub names, paths, ids; preview | new `apps/core/src/improve/trainingData.ts`, `packages/protocol/src/learning.ts` | Tests: no path, email or project name survives the scrub on fixture runs | M |
| LM11 | Training-data export and hold-out eval | Export approved runs and recipes as chat-format JSONL with tool calls; new eval group "tool-call exactness"; check that no eval item is in the export | `trainingData.ts`, `evals/bim/`, `apps/core/src/evals/bim.ts` | `t3lab` export writes a file; overlap check passes | M |
| LM12 | First QLoRA run (spike) | Fine-tune one ≤ 8B Apache-2.0 model on the export + synthetic tool-call data; eval before and after | `tools/finetune/` (scripts, README), results in `evals/bim/results/` | A written result: gain or no gain, with rows. No gain → stop here | L (needs a GPU) |
| LM13 | Ship a tuned model | GGUF Q4_K_M + Modelfile; install from a file or a release URL with a SHA-256 check (as `localEmbed.ts` does); shows in the live list like any model | `ollamaManage.ts`, advice file, `docs/user/` page | One click installs `t3lab-…` on a second PC; eval row matches | M |
| LM14 | User guide and loop | User page "Free local model"; a short page on when to retrain and how to roll back | `docs/user/`, this file | Page merged; rows in `tasks.md` and `done.md` | S |

| LM15 | Built-in runtime in the worker | Option A (`llama-cpp-python`) or B (`onnxruntime-genai` DirectML) in the knowledge worker, chosen by the wheel check; loopback OpenAI-compatible endpoint; "Built-in (this PC)" account | `apps/knowledge-py/`, `apps/core/src/worker/knowledge.ts`, `apps/core/src/providers/discover.ts` | On Windows with no Ollama, a tool-calling chat runs on the 4B model; installed by `uv` with no compiler and no admin | L |
| LM16 | Pack manifest and downloader | Manifest JSON (packs, files, SHA-256, size, licence, min RAM); chunked range download with resume; per-file SHA-256; one pack at a time; bandwidth limit; pause on metered network; disk check; remove pack | new `packages/protocol/src/modelPacks.ts`, new `apps/core/src/providers/packs.ts`, reuse of `localEmbed.ts` download code | Tests: a broken download resumes; a bad hash is rejected; a pack can be removed | M |
| LM17 | Offline and team-share packs | Import a pack from a zip or from the Team sync folder / a share; IT policy: allowed packs and download source | `packs.ts`, `packages/protocol/src/itPolicy.ts`, `docs/it-deployment.md` | A PC with no Internet installs Starter from a share | M |
| LM18 | LoRA add-on packs | Ship a tuned adapter (from LM12) as a small pack applied on the base model | `packs.ts`, worker runtime | A 50–300 MB add-on changes the eval row of the base model as measured in LM12 | M |

| LM19 | Slot manager | One list of slots (router, embed, rerank, helper, ocr, vision, main, speech); per slot: account, model, keep-loaded; RAM budget and load order with the RAM guard; settings page | new `packages/protocol/src/modelSlots.ts`, new `apps/core/src/providers/slots.ts`, `knowledge/service.ts`, settings UI | Tests: on a simulated 32 GB PC with Revit, asking for vision unloads main first; each slot falls back when its model is missing | L |
| LM20 | Built-in reranker | Run a small reranker in the worker for the rerank slot, no outside server | `apps/knowledge-py/`, `apps/core/src/knowledge/rerank.ts` | `spec-lookup.json` score with rerank on ≥ score without (numbers in the PR) | M |
| LM21 | Local vision OCR (Vision pack) | OCR step 3 with a local document VLM; tables to rows, title blocks to fields, JSON schema output; cloud stays as an opt-in choice | `apps/knowledge-py/`, OCR chain in `apps/core/src/knowledge/`, pack manifest | A scanned schedule and a title block become rows / fields offline | M |
| LM22 | OCR and per-slot evals | New eval group: scanned tables, title blocks, Vietnamese scans (with expected text); a score per slot in `RESULTS.md` | `evals/bim/ocr.json`, `apps/core/src/evals/bim.ts` | `pnpm eval:bim` reports a score per slot | M |

| LM23 | Learning review on the local helper | The review (7.6) can use the helper slot; when a local helper exists, offer to turn the review on (no cost) | `apps/core/src/improve/learning.ts`, slots (LM19), Settings → Learning | Review runs on the 4B with no cloud call; `learning.reviewed` shows 0 cost | S |
| LM24 | Refine a skill while in use | A run that used skill X and failed, was corrected or got a thumbs-down proposes a patch to X (diff shown); skill versions with roll back | `apps/core/src/skills/{proposals,skills}.ts`, `learning.ts` | Test: a corrected run yields a patch proposal for the skill it used; roll back restores the old text | M |
| LM25 | Skill and recipe scorecard | Count uses, success, corrections, thumbs and last use per skill and recipe; flag weak or unused ones in Improve | new `apps/core/src/improve/scorecard.ts`, Improve UI | Improve lists skills with numbers; a skill with 3 failures in a row is flagged | M |
| LM26 | Suggest a recipe | When a similar `harness__code_run` succeeds twice, propose "Save as recipe" with typed inputs | `apps/core/src/recipes/service.ts`, `learning.ts` | Test: two matching runs give one suggestion; nothing is saved without the user | M |
| LM27 | Optimise skill text on evals | Extend the optimizer from profile settings to the text of one skill; a candidate wins only if `evals/bim` is not worse and cost is not higher | `apps/core/src/improve/{optimizer,service}.ts` | One skill improved on a tagged eval group, numbers in the PR | L |
| LM28 | Team learning | Share accepted skills, memories and recipes through the Team sync folder; a lead reviews before others get them; scanner on import | `apps/core/src/team/`, skills, recipes | A skill accepted on PC 1 appears as "proposed by the team" on PC 2 | M |

LM01–LM09, LM15–LM17, LM19–LM28 need no training and give most of the value. Suggested build order:
LM01, LM04, LM15, LM16, LM03, LM05, LM06, LM19, LM07, LM08, LM09, LM20, LM22, LM21, LM17, then LM02
on real laptops. LM10–LM13 start only after LM02 and
LM09 show what is still wrong.

## Q.9 Owner questions

**2026-12-12:** the owner gave Claude full authority. Answers and the questions that still need facts are in [decisions.md](decisions.md).

| Id | Question | Default if no answer |
|---|---|---|
| QLM1 | What laptops do the four teams really have: RAM, CPU, GPU and VRAM, how many Macs? Is there an office PC with a 16–24 GB GPU? | Plan for tier A (32 GB, no GPU) |
| QLM2 | How big are the Revit models (RAM used by Revit on a normal day)? | 12 GB; the model gets about 12 GB |
| QLM3 | May approved chat runs be used as training data, with per-user consent and scrubbing? Who may see the export? | No data collection; LM10–LM13 wait |
| QLM4 | Licence policy: only Apache-2.0 / MIT, or also Gemma and Llama custom terms? | Apache-2.0 and MIT only |
| QLM5 | Distillation: may outputs of the cloud models you pay for be used to train a local model? Each provider's terms must be read first | No, until checked |
| QLM6 | When Ollama is not installed, may the Harness offer it as a second choice (link to the official installer)? | Answered in part (2026-12-12): the default must need no extra app (built-in runtime, Q.4.1); Ollama only when already there, plus a link |
| QLM7 | May scrubbed data go to a free cloud GPU (Colab / Kaggle) for training? | No; train only on a T3Lab machine |
| QLM8 | Is "local only, no cloud at all" the goal for some teams or projects, or is hybrid fine everywhere? | Hybrid, with a per-project "local only" switch |
| QLM9 | Where do packs come from: each model's official Hugging Face repository (free, no hosting), or a T3Lab mirror (Cloudflare R2, costs money above the free tier)? | Hugging Face at a pinned commit; team share for offline PCs |
| QLM10 | First run: start the Starter pack automatically when the user picks "Local" or "Both", and Standard in the background without asking again? | Starter at once; Standard asks once ("download 5 GB in the background?") |
| QLM11 | Are voice commands wanted (speech slot, Whisper small, about 0.5 GB more)? | No; the slot stays empty |
| QLM12 | Self-improving loop: turn the learning review on by default when a free local helper exists? Who reviews team-shared skills (a lead per team)? | Off until the user turns it on; one lead per team |

## Q.10 Risks

| Risk | Level | What we do |
|---|---|---|
| A small local model is much weaker than a cloud model at multi-step BIM work; users lose trust | High | Say it in the UI; route hard tasks up; every write is previewed and approved; recipes for repeat work |
| Not enough RAM next to Revit: swapping makes Revit and the model both crawl | High | RAM guard (LM06); smaller model by free RAM; never auto-load on a full PC |
| CPU speed: a long prompt takes minutes before the first word | High | Few tools, short prompts, cache reuse (LM09); warm-up; show progress; "too slow" trigger |
| The model list in this file is out of date or wrong | Medium | LM01 re-check; advice in a data file; live model list in the app |
| Vietnamese quality of the chosen model is poor | Medium | `vietnamese.json` weighs in LM02; glossary in RAG; answer-language tactic in the optimizer |
| Wrong tool call changes a model | Medium | Unchanged safety: review before apply, change sets, audit log; weak-model threshold on |
| Licence surprise (custom terms, usage policy) | Medium | QLM4; licence shown next to each advised model; LM01 |
| Training data leaks project or personal data | High | Off by default, scrubber, preview, local export only (LM10); QLM3, QLM7 |
| Provider terms forbid training on their outputs | Medium | QLM5 before any distillation |
| Fine-tune makes the model better on our eval and worse elsewhere | Medium | Hold-out set (LM11); keep the base model; ship only on a measured gain |
| Ollama changes its API or default settings | Low | Adapter tests with a fake server; LM Studio and llama.cpp paths stay |
| Downloads of 5–20 GB on office networks; disk space | Medium | Packs: Starter first (about 3 GB), the rest in the background; resume, disk check, team share (LM16, LM17) |
| No prebuilt Windows wheel for the built-in runtime (it would need a compiler) | Medium | LM15 checks first; option B (ONNX Runtime GenAI) as the fallback; Ollama if already installed |
| An unsigned helper binary is blocked by antivirus | Low (we ship none) | Reason not to bundle llama.cpp |
