// Copyright (c) 2026 WSO2 LLC. (https://www.wso2.com).
//
// WSO2 LLC. licenses this file to you under the Apache License,
// Version 2.0 (the "License"); you may not use this file except
// in compliance with the License.
// You may obtain a copy of the License at
//
// http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing,
// software distributed under the License is distributed on an
// "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
// KIND, either express or implied.  See the License for the
// specific language governing permissions and limitations
// under the License.

import { useState } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BlockOutcome, ChatBlock, ChatMessage } from "./types";
import type { AiToolDef } from "./index";

// a chat without a server: records what the workspace asks of it
const chat = vi.hoisted(() => ({
  shown: [] as unknown[],
  send: vi.fn(),
  say: vi.fn(),
  markApplied: vi.fn(),
  models: [] as { id: string; name: string }[],
  setModel: vi.fn(),
}));
vi.mock("./useAiChat", () => ({
  useAiChat: () => ({
    models: chat.models,
    model: chat.models[0]?.id ?? null,
    setModel: chat.setModel,
    messages: () => chat.shown,
    busy: null,
    usage: { calls: 0, usd: 0 },
    send: chat.send,
    stop: vi.fn(),
    newChat: vi.fn(),
    say: chat.say,
    listSessions: vi.fn(async () => []),
    openSession: vi.fn(),
    rate: vi.fn(),
    markApplied: chat.markApplied,
  }),
}));

const { AiWorkspace, useWorkHistory } = await import("./index");

type Work = { text: string };

// jsdom's File has no text()
const textOf = (f: File) =>
  new Promise<string>((ok) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.readAsText(f);
  });
type Note = { name: string; body: string };

const tool: AiToolDef<Work, Note, { asked: string }> = {
  id: "test_tool",
  url: "/ai",
  modes: [
    { id: "write", label: "Write", placeholder: "Ask for a change", streamed: true },
    { id: "check", label: "Check", placeholder: "Ask a question", streamed: true },
  ],
  files: {
    accept: ".txt",
    title: "Attach a note",
    maxBytes: 1_000_000,
    read: async (f) => {
      const body = await textOf(f);
      if (!body.trim()) throw new Error("That note is empty.");
      return { name: f.name, body };
    },
    label: (f) => `${f.name} (${f.body.length})`,
    modeFor: () => "check",
  },
  prepare: ({ text, files, work }) => {
    if (text === "keep") return null;
    if (text === "hello") return { reply: "Hi." };
    return { input: { text, context: { work: work.text, notes: files.map((f) => f.body) } }, meta: { asked: text } };
  },
  apply: (_mode, block, work, meta) => {
    const d = block.data as { text?: string };
    if (!d.text) return { checks: "Nothing to apply." };
    return { work: { text: `${d.text}${meta ? ` (${meta.asked})` : ""}` }, checks: work.text ? undefined : "was empty" };
  },
  canApply: (b) => (b.data as { text?: string }).text !== undefined,
};

const notices: string[] = [];

const copy = (w: Work): Work => ({ ...w });

function Page() {
  const history = useWorkHistory<Work>(copy);
  const [mode, setMode] = useState("write");
  if (!history.work) history.replace({ text: "draft" }, true);
  return (
    <AiWorkspace tool={tool} history={history} mode={mode} onModeChange={setMode} onNotice={(t) => void notices.push(t)}>
      <p data-testid="work">
        {history.work?.text} · {mode} · {history.canUndo ? "can undo" : "nothing to undo"}
      </p>
      <button onClick={history.undo}>Undo</button>
    </AiWorkspace>
  );
}

async function type(text: string) {
  const user = userEvent.setup();
  await user.type(screen.getByPlaceholderText(/Ask/), `${text}{Enter}`);
  return user;
}

// jsdom has no scrolling; the chat scrolls to its last message
Element.prototype.scrollIntoView ??= () => undefined;

beforeEach(() => {
  chat.shown = [];
  chat.send.mockReset();
  chat.say.mockReset();
  chat.markApplied.mockReset();
  chat.models = [];
  chat.setModel.mockReset();
  notices.length = 0;
});

describe("AiWorkspace", () => {
  it("shows a model picker only when there are two models or more", async () => {
    render(<Page />);
    expect(screen.queryByRole("combobox", { name: "Model" })).toBeNull();
  });

  it("lets the person choose a model", async () => {
    chat.models = [
      { id: "claude-sonnet-5-5", name: "Sonnet 5.5" },
      { id: "claude-haiku-5-5", name: "Haiku 5.5" },
    ];
    render(<Page />);
    const user = userEvent.setup();
    const picker = screen.getByRole("combobox", { name: "Model" });
    expect(picker).toHaveTextContent("Sonnet 5.5");
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: "Haiku 5.5" }));
    expect(chat.setModel).toHaveBeenCalledWith("claude-haiku-5-5");
  });

  it("sends what the tool prepares, and applies the result as one undo step", async () => {
    render(<Page />);
    await type("shorter");
    expect(chat.send).toHaveBeenCalledTimes(1);
    const [mode, input, onBlock] = chat.send.mock.calls[0] as [string, unknown, (b: ChatBlock) => BlockOutcome];
    expect(mode).toBe("write");
    expect(input).toEqual({ text: "shorter", context: { work: "draft", notes: [] } });

    let outcome: BlockOutcome = {};
    act(() => {
      outcome = onBlock({ kind: "text", data: { text: "short" } });
    });
    expect(outcome).toEqual({ applied: true, checks: undefined });
    expect(screen.getByTestId("work")).toHaveTextContent("short (shorter)");
    await userEvent.setup().click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByTestId("work")).toHaveTextContent("draft");
  });

  it("leaves the work alone when a result changes nothing", async () => {
    render(<Page />);
    await type("why?");
    const onBlock = chat.send.mock.calls[0][2] as (b: ChatBlock) => BlockOutcome;
    let outcome: BlockOutcome = {};
    act(() => {
      outcome = onBlock({ kind: "text", data: {} });
    });
    expect(outcome).toEqual({ applied: undefined, checks: "Nothing to apply." });
    expect(screen.getByTestId("work")).toHaveTextContent("nothing to undo");
  });

  it("shows a reply made in code without calling Claude", async () => {
    render(<Page />);
    await type("hello");
    expect(chat.send).not.toHaveBeenCalled();
    expect(chat.say).toHaveBeenCalledWith("write", "hello", { asUser: true });
    expect(chat.say).toHaveBeenCalledWith("write", "Hi.");
  });

  it("keeps the text when the tool sends nothing", async () => {
    render(<Page />);
    await type("keep");
    expect(chat.send).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText(/Ask/)).toHaveValue("keep");
  });

  it("reads an attached file, switches mode, sends it once and clears it", async () => {
    const { container } = render(<Page />);
    const user = userEvent.setup();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(["the note"], "n.txt", { type: "text/plain" }));
    await screen.findByText("n.txt (8)");
    expect(screen.getByTestId("work")).toHaveTextContent("check");
    await user.type(screen.getByPlaceholderText(/Ask/), "use it{Enter}");
    expect((chat.send.mock.calls[0][1] as { context: unknown }).context).toEqual({ work: "draft", notes: ["the note"] });
    await waitFor(() => expect(screen.queryByText("n.txt (8)")).not.toBeInTheDocument());
  });

  it("tells the person when a file can't be used", async () => {
    const { container } = render(<Page />);
    const user = userEvent.setup();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(["  "], "empty.txt", { type: "text/plain" }));
    await waitFor(() => expect(notices).toEqual(["That note is empty."]));
    const big = new File(["x"], "big.txt", { type: "text/plain" });
    Object.defineProperty(big, "size", { value: 2_000_000 });
    await user.upload(input, big);
    await waitFor(() => expect(notices[1]).toBe("That file is too large (max 1 MB)."));
  });

  it("applies a reply from a reopened thread onto the current work", async () => {
    chat.shown = [
      { id: "a", role: "assistant", text: "Here.", block: { kind: "text", data: { text: "again" } } },
      { id: "b", role: "assistant", text: "No result.", block: { kind: "text", data: { other: 1 } } },
    ] satisfies ChatMessage[];
    render(<Page />);
    const buttons = screen.getAllByRole("button", { name: "Apply" });
    expect(buttons).toHaveLength(1);
    await userEvent.setup().click(buttons[0]);
    expect(chat.markApplied).toHaveBeenCalledWith("write", "a", { applied: true, checks: undefined });
    expect(screen.getByTestId("work")).toHaveTextContent("again");
  });
});

// ---- a tool with state: Claude's changes go through the workspace -------------------------

type Post = { title: string; body: string };

const postTool: AiToolDef<Post> = {
  id: "post_tool",
  url: "/ai",
  modes: [{ id: "edit", label: "Edit", placeholder: "Ask for a change", streamed: true, state: true }],
  prepare: ({ text }) => ({ input: { text, context: {} } }),
  apply: () => ({}),
  state: {
    toState: (w) => ({ ...w }),
    fromState: (s) => ({ ...(s as Post) }),
    applied: (before, after) => [(before as Post).title !== (after as Post).title ? "title changed" : ""],
  },
};

function PostPage() {
  const history = useWorkHistory<Post>((w) => ({ ...w }));
  if (!history.work) history.replace({ title: "Draft", body: "Body" }, true);
  return (
    <AiWorkspace tool={postTool} history={history} mode="edit" onModeChange={() => undefined}>
      <p data-testid="post">
        {history.work?.title} / {history.work?.body} / {history.undoLabel ?? "no label"}
      </p>
      <button onClick={() => history.change((w) => void (w.body = "Mine"))}>Type in the body</button>
    </AiWorkspace>
  );
}

describe("AiWorkspace with state", () => {
  it("sends the state and applies Claude's change, leaving out what the person changed meanwhile", async () => {
    render(<PostPage />);
    const user = await type("shorter");
    const [, input, onBlock] = chat.send.mock.calls[0] as [string, { state: unknown }, (b: ChatBlock) => BlockOutcome];
    expect(input.state).toEqual({ title: "Draft", body: "Body" });

    await user.click(screen.getByText("Type in the body")); // while Claude works
    let out: BlockOutcome = {};
    act(() => {
      out = onBlock({
        kind: "change",
        data: {
          by: "ai",
          label: "Shorter",
          steps: [
            { op: "set", path: "title", value: "T" },
            { op: "set", path: "body", value: "Claude's body" },
          ],
        },
      });
    });
    expect(out.applied).toBe(true);
    expect(out.checks).toBe("title changed\nLeft out 1 step on parts you changed meanwhile.");
    expect(screen.getByTestId("post").textContent).toBe("T / Mine / Claude: Shorter");
  });

  it("applies nothing when the change no longer fits", async () => {
    render(<PostPage />);
    await type("x");
    const onBlock = chat.send.mock.calls[0][2] as (b: ChatBlock) => BlockOutcome;
    let out: BlockOutcome = {};
    act(() => {
      out = onBlock({ kind: "change", data: { by: "ai", label: "x", steps: [{ op: "remove", path: "items/i9" }] } });
    });
    expect(out.applied).toBe(false);
    expect(out.checks).toMatch(/no longer fits/);
    expect(screen.getByTestId("post").textContent).toBe("Draft / Body / no label");
  });
});
