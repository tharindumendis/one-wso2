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

// Reading the shared AI chat's server-sent events: `data: {json}` frames separated by a
// blank line (other lines, such as `event:` or comments, are ignored). A stream that ends without `done` or
// `error` is reported as "incomplete" (a gateway or network cut), never as success.

import type { ChatEvent } from "./types";

export type StreamEnd = "done" | "error" | "incomplete";

/** Splits buffered text into complete frames; returns the events and the unfinished rest. */
export function parseFrames(buffer: string): { events: ChatEvent[]; rest: string } {
  const events: ChatEvent[] = [];
  const parts = buffer.replace(/\r\n/g, "\n").split("\n\n");
  const rest = parts.pop() ?? "";
  for (const part of parts) {
    const data = part
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data) continue;
    try {
      events.push(JSON.parse(data) as ChatEvent);
    } catch {
      // a malformed frame is skipped; the end check still catches a broken stream
    }
  }
  return { events, rest };
}

/** Reads a chat response to the end, calling onEvent for every event. */
export async function readChatStream(res: Response, onEvent: (e: ChatEvent) => void): Promise<StreamEnd> {
  if (!res.body) return "incomplete";
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let end: StreamEnd = "incomplete";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const { events, rest } = parseFrames(buf);
    buf = rest;
    for (const e of events) {
      if (e.type === "done") end = "done";
      else if (e.type === "error") end = "error";
      onEvent(e);
    }
  }
  const { events } = parseFrames(buf + "\n\n");
  for (const e of events) {
    if (e.type === "done") end = "done";
    else if (e.type === "error") end = "error";
    onEvent(e);
  }
  return end;
}
