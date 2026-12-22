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

import { describe, expect, it } from "vitest";
import { parseFrames, readChatStream } from "./sse";

function streamOf(chunks: string[]): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      chunks.forEach((s) => c.enqueue(enc.encode(s)));
      c.close();
    },
  });
  return new Response(body);
}

describe("parseFrames", () => {
  it("returns complete frames and keeps the unfinished rest", () => {
    const { events, rest } = parseFrames('data: {"type":"token","text":"Hi"}\n\ndata: {"type":"tok');
    expect(events).toEqual([{ type: "token", text: "Hi" }]);
    expect(rest).toBe('data: {"type":"tok');
  });

  it("joins a frame's data lines, and ignores event, id and comment lines", () => {
    const { events } = parseFrames(': keep-alive\nevent: message\nid: 7\ndata: {"type":"token",\ndata: "text":"a"}\n\n');
    expect(events).toEqual([{ type: "token", text: "a" }]);
    expect(parseFrames(": ping\n\n").events).toEqual([]);
  });

  it("accepts CRLF framing and skips a malformed frame", () => {
    const { events } = parseFrames('data: nope\r\n\r\ndata: {"type":"done","text":""}\r\n\r\n');
    expect(events.map((e) => e.type)).toEqual(["done"]);
  });
});

describe("readChatStream", () => {
  it("reports done when the stream ends with done, across split chunks", async () => {
    const seen: string[] = [];
    const end = await readChatStream(
      streamOf(['data: {"type":"tok', 'en","text":"a"}\n\n', 'data: {"type":"done","text":"a"}\n\n']),
      (e) => seen.push(e.type),
    );
    expect(seen).toEqual(["token", "done"]);
    expect(end).toBe("done");
  });

  it("reads a last frame with no blank line after it", async () => {
    const seen: string[] = [];
    const end = await readChatStream(streamOf(['data: {"type":"token","text":"a"}\n\n', 'data: {"type":"done","text":"a"}']), (e) =>
      seen.push(e.type),
    );
    expect(seen).toEqual(["token", "done"]);
    expect(end).toBe("done");
  });

  it("joins a CRLF split between two chunks", async () => {
    const seen: string[] = [];
    const end = await readChatStream(
      streamOf(['data: {"type":"token","text":"a"}\r\n\r', '\ndata: {"type":"done","text":"a"}\r', "\n\r\n"]),
      (e) => seen.push(e.type),
    );
    expect(seen).toEqual(["token", "done"]);
    expect(end).toBe("done");
  });

  it("reports error", async () => {
    const end = await readChatStream(streamOf(['data: {"type":"error","code":"failed","message":"x"}\n\n']), () => {});
    expect(end).toBe("error");
  });

  it("reports a cut stream as incomplete, never success", async () => {
    const end = await readChatStream(streamOf(['data: {"type":"token","text":"a"}\n\n']), () => {});
    expect(end).toBe("incomplete");
  });
});
