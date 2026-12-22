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

// The shared AI chat's contract with the Marketing Ops backend (backend/shared/ai_chat)
// and with the tools that embed it. A tool describes its modes and applies the result
// blocks Claude sends back; everything else (streaming, history, threads, ratings,
// errors) lives here.

import type { Change, Step } from "./changes";

/** One of the options a mode with returns="options" offers; nothing applies until it is picked. */
export interface ChangeOption {
  title: string;
  why: string;
  change: Change;
}
import type { ReactNode } from "react";

/** One server-sent event of a chat turn (backend/shared/ai_chat/sse.py). */
export type ChatEvent =
  | { type: "start"; mode: string; request_id: string; session_id: string | null }
  | { type: "token"; text: string }
  | { type: "tool"; name: string; label: string }
  | { type: "block"; kind: string; data: unknown }
  | { type: "change"; by: "ai"; label: string; base: number | null; steps: Step[] }
  | { type: "options"; options: ChangeOption[] }
  | {
      type: "usage";
      input_tokens: number;
      output_tokens: number;
      cache_read_tokens: number;
      cache_write_tokens: number;
      cost_usd: number;
    }
  | { type: "error"; code: string; message: string }
  | {
      type: "done";
      text: string;
      blocks: string[];
      stop_reason: string;
      session_id: string | null;
      turn: number | null;
    };

/** A structured result in a reply: an email, a design, suggestions… The tool decides. */
export interface ChatBlock {
  kind: string;
  data: unknown;
}

/** What the tool did with a block, shown under the reply. */
export interface BlockOutcome {
  applied?: boolean;
  /** notes from the tool's own checks (missing links, fixes made in code) */
  checks?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  /** the attached file's text, kept here for the tool's own checks (the server sends it to Claude) */
  ctx?: string;
  /** attached file name, shown on the message */
  file?: string;
  /** thumbnails of images sent with this message */
  imgs?: string[];
  streaming?: boolean;
  /** what Claude is doing while the reply is on its way (a tool's label) */
  status?: string;
  bad?: boolean;
  applied?: boolean;
  checks?: string;
  /** the turn's number in the stored thread (for ratings) */
  turn?: number;
  rating?: "up" | "down" | null;
  /** the result block of this reply, kept to apply it again from a reopened thread */
  block?: ChatBlock;
  /** said by the tool itself (no Claude call) */
  local?: boolean;
}

export interface ChatModeDef {
  id: string;
  label: string;
  placeholder: string;
  /** one line under the composer */
  hint?: string;
  /** shown before the first message */
  intro?: ReactNode;
  starters?: string[];
  /** true: the reply streams in as text; false: one-shot, progress until the result */
  streamed: boolean;
  /** progress text while a one-shot reply is being made */
  busyLabel?: string;
  /** send the tool's state (AiToolDef.state): the mode changes it, or reads it */
  state?: boolean;
}

export interface ChatImage {
  /** data URL for the thumbnail */
  url: string;
  media_type: string;
  /** base64 without the data: prefix */
  data: string;
}

/** A file the user attached, as text the tool extracted from it. The server words it for Claude. */
export interface ChatAttachment {
  name: string;
  /** one of the kinds the tool's backend profile accepts, e.g. "email" | "document" */
  kind: string;
  text: string;
}

/** One message to send, built by the tool from the composer text and its attachments.
 *  Only data: the server keeps the conversation and writes the prompt. */
export interface SendInput {
  /** what the user typed (or a default prompt for an attachment) */
  text: string;
  attachment?: ChatAttachment;
  images?: ChatImage[];
  /** the tool's own request data, checked by the server against the mode's schema */
  context: Record<string, unknown>;
  /** the tool's state (set by the workspace for a mode with `state`) */
  state?: unknown;
  /** paths the person points at ("this section") */
  focus?: string[];
}

export interface ChatSessionSummary {
  id: string;
  mode: string;
  title: string;
  turn_count: number;
  created_at: string;
  updated_at: string;
}

export interface StoredTurn {
  at: string;
  prompt: string;
  attachment?: { name: string; kind: string };
  text: string;
  blocks: { kind: string; data?: unknown; dropped?: boolean }[];
  rating: "up" | "down" | null;
  /** the turn's number: it stays the same when older turns are trimmed */
  n?: number;
}

export interface ChatSession extends Omit<ChatSessionSummary, "turn_count"> {
  turns: StoredTurn[];
}

export interface ChatUsageTotal {
  calls: number;
  usd: number;
}
