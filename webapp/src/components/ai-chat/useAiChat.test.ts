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

import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const http = vi.hoisted(() => ({ fetchWithReauth: vi.fn(), authedGet: vi.fn(), authedPut: vi.fn() }));
vi.mock("@api/http", () => http);
vi.mock("@hooks/useAccessToken", () => ({ useAccessToken: () => async () => "token" }));
vi.mock("./useAiTools", () => ({ useAiTools: () => ({ data: { models: [], default_model: null } }) }));

import { useAiChat } from "./useAiChat";

const enc = new TextEncoder();
const frame = (e: object) => `data: ${JSON.stringify(e)}\n\n`;
const done = (session_id = "s1") => frame({ type: "done", text: "", blocks: [], stop_reason: "end_turn", session_id, turn: 0 });

/** a reply the test feeds by hand; aborting the request errors it, as fetch does */
function liveReply() {
  let c!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (x) => void (c = x) });
  let signal: AbortSignal | undefined;
  const respond = (_url: string, init: RequestInit) => {
    signal = init.signal ?? undefined;
    signal?.addEventListener("abort", () => c.error(new DOMException("Aborted", "AbortError")));
    return Promise.resolve(new Response(body));
  };
  return {
    respond,
    push: (s: string) => c.enqueue(enc.encode(s)),
    end: () => c.close(),
    aborted: () => signal?.aborted ?? false,
  };
}

const whole = (...frames: string[]) => () => Promise.resolve(new Response(frames.join("")));
const sentBody = (n: number) => JSON.parse(http.fetchWithReauth.mock.calls[n][1].body as string);

function setup() {
  return renderHook(() => useAiChat({ url: "/api/ai", tool: "email_builder" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
});

describe("useAiChat", () => {
  it("streams a reply, hands its change to the tool and continues the server's thread", async () => {
    http.fetchWithReauth.mockImplementationOnce(
      whole(
        frame({ type: "token", text: "Shorter " }),
        frame({ type: "change", by: "ai", label: "Shorter", base: null, steps: [{ op: "set", path: "preheader", value: "x" }] }),
        frame({ type: "usage", cost_usd: 0.01 }),
        done("s1"),
      ),
    );
    const onBlock = vi.fn(() => ({ applied: true }));
    const { result } = setup();
    await act(() => result.current.send("edit", { text: "shorter", context: {} }, onBlock));
    expect(onBlock).toHaveBeenCalledWith(expect.objectContaining({ kind: "change" }));
    const reply = result.current.messages("edit")[1];
    expect(reply).toMatchObject({ role: "assistant", text: "Shorter", applied: true, streaming: false });
    expect(result.current.usage.calls).toBe(1);

    http.fetchWithReauth.mockImplementationOnce(whole(done("s1")));
    await act(() => result.current.send("edit", { text: "again", context: {} }, onBlock));
    expect(sentBody(1)).toMatchObject({ tool: "email_builder", mode: "edit", prompt: "again", session_id: "s1" });
  });

  it("turns an HTTP error into a message: the server's own, or one for 403", async () => {
    http.fetchWithReauth
      .mockResolvedValueOnce(new Response("forbidden", { status: 403 }))
      .mockResolvedValueOnce(Response.json({ detail: { code: "BAD_STATE", message: "The email is too large." } }, { status: 400 }))
      .mockResolvedValueOnce(new Response("", { status: 502 }));
    const { result } = setup();
    await act(() => result.current.send("edit", { text: "a", context: {} }, vi.fn()));
    await act(() => result.current.send("edit", { text: "b", context: {} }, vi.fn()));
    await act(() => result.current.send("edit", { text: "c", context: {} }, vi.fn()));
    const replies = result.current.messages("edit").filter((m) => m.role === "assistant");
    expect(replies.map((m) => m.bad)).toEqual([true, true, true]);
    expect(replies[0].text).toBe("You don't have access to this AI tool.");
    expect(replies[1].text).toBe("The email is too large.");
    expect(replies[2].text).toMatch(/HTTP 502/);
  });

  it("reports a stream that ends without done as a failure, keeping what came", async () => {
    http.fetchWithReauth.mockImplementationOnce(whole(frame({ type: "token", text: "Half" })));
    const { result } = setup();
    await act(() => result.current.send("edit", { text: "a", context: {} }, vi.fn()));
    const reply = result.current.messages("edit")[1];
    expect(reply.bad).toBe(true);
    expect(reply.text).toBe("Half\n\nThe answer stopped before it finished. Try again.");
  });

  it("stops a reply, and sends nothing while one is on its way", async () => {
    const live = liveReply();
    http.fetchWithReauth.mockImplementationOnce(live.respond);
    const { result } = setup();
    let first!: Promise<void>;
    act(() => void (first = result.current.send("edit", { text: "a", context: {} }, vi.fn())));
    await waitFor(() => expect(result.current.busy).toBe("edit"));
    await act(() => result.current.send("edit", { text: "again", context: {} }, vi.fn()));
    expect(http.fetchWithReauth).toHaveBeenCalledTimes(1);
    act(() => result.current.stop());
    await act(() => first);
    expect(live.aborted()).toBe(true);
    expect(result.current.busy).toBeNull();
    expect(result.current.messages("edit").map((m) => m.text)).toEqual(["a", "Stopped."]);
  });

  it("opening a stored chat stops the reply on its way, which then changes nothing", async () => {
    const live = liveReply();
    http.fetchWithReauth.mockImplementationOnce(live.respond);
    http.authedGet.mockResolvedValueOnce({ id: "s2", turns: [{ prompt: "old", text: "Old answer", blocks: [] }] });
    const onBlock = vi.fn();
    const { result } = setup();
    let first!: Promise<void>;
    act(() => void (first = result.current.send("edit", { text: "a", context: {} }, onBlock)));
    await waitFor(() => expect(result.current.busy).toBe("edit"));
    await act(() => result.current.openSession("edit", "s2"));
    await act(() => first);
    expect(live.aborted()).toBe(true);
    expect(onBlock).not.toHaveBeenCalled();
    expect(result.current.messages("edit").map((m) => m.text)).toEqual(["old", "Old answer"]);

    http.fetchWithReauth.mockImplementationOnce(whole(done("s2")));
    await act(() => result.current.send("edit", { text: "next", context: {} }, vi.fn()));
    expect(sentBody(1).session_id).toBe("s2");
  });

  it("rates a reopened turn by its stored number, which stays put when older turns are trimmed", async () => {
    http.authedGet.mockResolvedValueOnce({ id: "s2", turns: [{ prompt: "p", text: "Kept", blocks: [], rating: null, n: 7 }] });
    http.authedPut.mockResolvedValueOnce({});
    const { result } = setup();
    await act(() => result.current.openSession("edit", "s2"));
    const reply = result.current.messages("edit")[1];
    await act(() => result.current.rate("edit", reply.id, "up"));
    expect(http.authedPut.mock.calls[0][0]).toContain("/sessions/s2/turns/7/rating");
  });

  it("stops the reply when the page goes away", async () => {
    const live = liveReply();
    http.fetchWithReauth.mockImplementationOnce(live.respond);
    const { result, unmount } = setup();
    act(() => void result.current.send("edit", { text: "a", context: {} }, vi.fn()));
    await waitFor(() => expect(result.current.busy).toBe("edit"));
    unmount();
    expect(live.aborted()).toBe(true);
  });
});
