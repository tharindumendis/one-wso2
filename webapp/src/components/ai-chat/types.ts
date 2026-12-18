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

import type { ReactNode } from "react";

/** One server-sent event of a chat turn (backend/shared/ai_chat/sse.py). */
export type ChatEvent =
  | { type: "start"; mode: string; request_id: string; session_id: string | null }
  | { type: "token"; text: string }
  | { type: "block"; kind: string; data: unknown }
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
  /** text Claude also sees with this user message (an attached file's content) */
  ctx?: string;
  /** attached file name, shown on the message */
  file?: string;
  /** thumbnails of images sent with this message */
  imgs?: string[];
  streaming?: boolean;
  bad?: boolean;
  applied?: boolean;
  checks?: string;
  /** the turn index in the stored thread (for ratings) */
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
  /** appended to an applied reply in the history Claude sees next turn */
  appliedNote?: string;
  /** the backend keeps this mode's conversations (Recent chats) */
  threads?: boolean;
}

export interface ChatImage {
  /** data URL for the thumbnail */
  url: string;
  media_type: string;
  /** base64 without the data: prefix */
  data: string;
}

/** One message to send, built by the tool from the composer text and its attachments. */
export interface SendInput {
  /** what the user typed (or a default prompt for an attachment) */
  text: string;
  ctx?: string;
  file?: string;
  images?: ChatImage[];
  /** the tool's own request data, e.g. the current email */
  context: Record<string, unknown>;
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
  text: string;
  blocks: { kind: string; data?: unknown; dropped?: boolean }[];
  rating: "up" | "down" | null;
}

export interface ChatSession extends Omit<ChatSessionSummary, "turn_count"> {
  turns: StoredTurn[];
}

export interface ChatUsageTotal {
  calls: number;
  usd: number;
}
