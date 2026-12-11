/**
 * Images a tool returns (the add-in's export_image, an MCP image block) reach a model that reads
 * images: kept within the limits, stored in the tool.result event, put in the tool result for each
 * provider, left out of older steps and turned into a note for a model without image input.
 */
import { TOOL_IMAGE_MAX, TOOL_IMAGE_MAX_BYTES, type BusEvent, type ChatMessage, type ToolResultPayload } from "@t3lab/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { dropOldToolImages, eventToMessage, oldToolImageNote } from "../src/context/assembly.js";
import { materialize, toolImageNotRead } from "../src/context/native.js";
import { HostClient } from "../src/hosts/client.js";
import { HostToolServer } from "../src/hosts/tools.js";
import { toAnthropicMessages } from "../src/providers/anthropic.js";
import { requestMessages } from "../src/providers/bedrock.js";
import { toResponsesInput } from "../src/providers/chatgptPlan.js";
import { TOOL_IMAGES_NOTE, toOpenAIMessages } from "../src/providers/openaiCompatible.js";
import { base64Bytes, resultContent } from "../src/tools/toolImages.js";
import { fakeAddin, freePorts, type FakeAddin } from "./fakeHostAddin.js";

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");
const big = (bytes: number) => Buffer.alloc(bytes, 1).toString("base64");

describe("resultContent (tools/toolImages.ts)", () => {
  it("keeps PNG, JPEG and WebP images within the limits and names each one in the text", () => {
    const r = resultContent(
      [
        { type: "text", text: '{"view":"Level 1"}' },
        { type: "image", data: PNG, mimeType: "image/png" },
        { type: "image", data: PNG, mimeType: "image/jpg" },
      ],
      "the Revit add-in",
    );
    expect(r.images).toEqual([
      { mediaType: "image/png", data: PNG },
      { mediaType: "image/jpeg", data: PNG },
    ]);
    expect(r.text.split("\n")).toEqual([
      '{"view":"Level 1"}',
      "[image 1 (image/png, 0.0 MB) returned by the Revit add-in: attached to this result]",
      "[image 2 (image/jpeg, 0.0 MB) returned by the Revit add-in: attached to this result]",
    ]);
  });

  it("names the images it does not send, with the reason", () => {
    const blocks = [
      { type: "image", data: big(TOOL_IMAGE_MAX_BYTES + 1), mimeType: "image/png" },
      { type: "image", data: PNG, mimeType: "image/svg+xml" },
      { type: "image", mimeType: "image/png" },
      ...Array.from({ length: TOOL_IMAGE_MAX + 1 }, () => ({ type: "image", data: PNG, mimeType: "image/png" })),
      { type: "resource", mimeType: "application/json" },
    ];
    const r = resultContent(blocks, "the add-in");
    expect(r.images).toHaveLength(TOOL_IMAGE_MAX);
    expect(r.text).toMatch(/not sent: it is 3\.5 MB, over the 3\.5 MB limit; ask for a smaller image/);
    expect(r.text).toMatch(/image\/svg\+xml returned by the add-in; not sent: only PNG, JPEG and WebP are sent/);
    expect(r.text).toMatch(/not sent: it came without data/);
    expect(r.text).toMatch(new RegExp(`not sent: only ${TOOL_IMAGE_MAX} images of one result are sent`));
    expect(r.text).toMatch(/\[resource block application\/json\]/);
  });

  it("counts base64 bytes without decoding", () => {
    for (const n of [0, 1, 2, 3, 4, 1000]) expect(base64Bytes(Buffer.alloc(n).toString("base64"))).toBe(n);
  });
});

describe("the Revit add-in's image result", () => {
  let open: FakeAddin[] = [];
  afterEach(async () => {
    await Promise.all(open.map((a) => a.close()));
    open = [];
  });

  it("export_image gives the image with the result; an error result stays text only", async () => {
    const ports = await freePorts(1);
    const tools = [{ name: "export_image", description: "Export the view as an image", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true } }];
    open.push(
      await fakeAddin(ports.min, {
        tools,
        onContent: (_name, args) =>
          args.fail
            ? undefined
            : [
                { type: "text", text: '{"width":1600}' },
                { type: "image", data: PNG, mimeType: "image/png" },
              ],
        onCall: () => {
          throw new Error("No view is open");
        },
      }),
    );
    const s = new HostToolServer(new HostClient("revit", { ports, tokenFile: null }));
    await s.refresh();
    const ctx = { conversationId: "c", rootFolder: null };
    const ok = await s.call("export_image", {}, ctx);
    expect(ok.isError).toBe(false);
    expect(ok.images).toEqual([{ mediaType: "image/png", data: PNG }]);
    expect(ok.text).toMatch(/^\{"width":1600\}\n\[image 1 \(image\/png, 0\.0 MB\) returned by the Revit add-in: attached to this result\]$/);
    const bad = await s.call("export_image", { fail: true }, ctx);
    expect(bad).toEqual({ text: "No view is open (revit_busy)", isError: true });
  });
});

const resultEvent = (payload: Partial<ToolResultPayload>, parentId?: string): BusEvent =>
  ({ id: "e1", seq: 1, ts: "", conversationId: "c", type: "tool.result", from: { kind: "tool", id: "t" }, to: { kind: "model", id: "m" }, ...(parentId ? { parentId } : {}), payload: { callId: "c1", toolId: "revit__export_image", text: "t", isError: false, durationMs: 1, ...payload } }) as unknown as BusEvent;

const step = (id: string, image: boolean): ChatMessage[] => [
  { role: "assistant", parts: [{ type: "tool_call", id, name: "revit__export_image", args: {} }] },
  { role: "tool", parts: [{ type: "tool_result", callId: id, content: [{ type: "text", text: id }, ...(image ? [{ type: "image" as const, mediaType: "image/png", data: PNG }] : [])] }] },
];

describe("tool images in the context", () => {
  it("a stored tool.result with images becomes a tool result with image parts", () => {
    const m = eventToMessage(resultEvent({ images: [{ mediaType: "image/png", data: PNG }] }))!;
    expect(m).toEqual({ role: "tool", parts: [{ type: "tool_result", callId: "c1", content: [{ type: "text", text: "t" }, { type: "image", mediaType: "image/png", data: PNG }], isError: false }] });
    expect(eventToMessage(resultEvent({ images: [{ mediaType: "image/png", data: PNG }] }, "parent"))).toBeUndefined();
  });

  it("images older than the last two steps become a note; the recent ones stay", () => {
    const msgs = [{ role: "user" as const, parts: [{ type: "text" as const, text: "look" }] }, ...step("a", true), ...step("b", true), ...step("c", true)];
    const out = dropOldToolImages(msgs);
    const content = (i: number) => (out[i]!.parts[0] as Extract<ChatMessage["parts"][number], { type: "tool_result" }>).content;
    expect(content(2)).toEqual([{ type: "text", text: "a" }, { type: "text", text: oldToolImageNote("image/png", 2) }]);
    expect(content(4)[1]!.type).toBe("image");
    expect(content(6)[1]!.type).toBe("image");
    expect(dropOldToolImages(step("x", false))).toEqual(step("x", false));
  });

  it("a model without image input gets a note; maxImages still counts tool images", () => {
    const msgs = [...step("a", true), ...step("b", true)];
    const none = materialize(msgs, { nativePdf: false, toolImages: false }, () => undefined);
    expect(JSON.stringify(none)).not.toContain('"type":"image"');
    expect(JSON.stringify(none)).toContain(toolImageNotRead("image/png"));
    const one = materialize(msgs, { nativePdf: false, maxImages: 1 }, () => undefined);
    expect(JSON.stringify(one).match(/"type":"image"/g)).toHaveLength(1);
  });
});

describe("tool images in each provider's request", () => {
  const msgs: ChatMessage[] = [
    { role: "user", parts: [{ type: "text", text: "show me" }] },
    { role: "assistant", parts: [{ type: "tool_call", id: "a", name: "revit__export_image", args: {} }, { type: "tool_call", id: "b", name: "revit__query", args: {} }] },
    { role: "tool", parts: [{ type: "tool_result", callId: "a", content: [{ type: "text", text: "img" }, { type: "image", mediaType: "image/png", data: PNG }] }] },
    { role: "tool", parts: [{ type: "tool_result", callId: "b", content: [{ type: "text", text: "2 walls" }] }] },
    { role: "assistant", parts: [{ type: "text", text: "done" }] },
  ];

  it("Claude: the image is a block of the tool result; text-only results stay a string", () => {
    const r = toAnthropicMessages(msgs);
    expect(r.messages[2]!.content).toEqual([
      { type: "tool_result", tool_use_id: "a", content: [{ type: "text", text: "img" }, { type: "image", source: { type: "base64", media_type: "image/png", data: PNG } }] },
      { type: "tool_result", tool_use_id: "b", content: "2 walls" },
    ]);
  });

  it("Bedrock: the image is in the toolResult content", () => {
    const { messages } = requestMessages({ model: "m", messages: msgs });
    const results = messages[2]!.content!;
    expect(results[0]).toEqual({ toolResult: { toolUseId: "a", status: "success", content: [{ text: "img" }, { image: { format: "png", source: { bytes: Buffer.from(PNG, "base64") } } }] } });
    expect(results[1]).toEqual({ toolResult: { toolUseId: "b", status: "success", content: [{ text: "2 walls" }] } });
  });

  it("OpenAI-style: every tool message first, then one user message with the images", () => {
    const out = toOpenAIMessages(msgs);
    expect(out.map((m) => m.role)).toEqual(["user", "assistant", "tool", "tool", "user", "assistant"]);
    expect(out[4]).toEqual({ role: "user", content: [{ type: "text", text: TOOL_IMAGES_NOTE }, { type: "image_url", image_url: { url: `data:image/png;base64,${PNG}` } }] });
    expect(toOpenAIMessages(msgs.slice(0, 4)).at(-1)!.role).toBe("user");
  });

  it("ChatGPT plan (Responses): the outputs, then one user item with the images", () => {
    const { input } = toResponsesInput(msgs);
    expect(input.map((i) => ("type" in i ? i.type : i.role))).toEqual(["user", "function_call", "function_call", "function_call_output", "function_call_output", "user", "assistant"]);
    expect(input[5]).toEqual({ role: "user", content: [{ type: "input_text", text: TOOL_IMAGES_NOTE }, { type: "input_image", image_url: `data:image/png;base64,${PNG}` }] });
  });
});
