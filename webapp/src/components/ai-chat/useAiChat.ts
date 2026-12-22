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

// State and requests of the shared AI chat: one conversation per mode, streaming,
// stop, new chat, stored threads (Recent chats) and ratings. The tool only builds what
// to send and applies the result blocks (onBlock).

import { useCallback, useEffect, useRef, useState } from "react";
import { authedGet, authedPut, fetchWithReauth } from "@api/http";
import { useAccessToken } from "@hooks/useAccessToken";
import { readChatStream } from "./sse";
import { useAiTools, type ChatModel } from "./useAiTools";
import type {
  BlockOutcome,
  ChatBlock,
  ChatMessage,
  ChatSession,
  ChatSessionSummary,
  ChatUsageTotal,
  SendInput,
} from "./types";

interface Thread {
  messages: ChatMessage[];
  sessionId: string | null;
}

export interface UseAiChatOptions {
  /** the AI routes, marketingOpsServiceUrls.aiChat (/api/ai) */
  url: string;
  /** the tool's id on the server, e.g. "email_builder" */
  tool: string;
}

export type { ChatModel };

export interface AiChatState {
  /** the models to choose from; fewer than two: no choice is shown */
  models: ChatModel[];
  /** the model sent with each request, or null for each mode's own */
  model: string | null;
  setModel: (id: string) => void;
  messages: (mode: string) => ChatMessage[];
  /** the mode whose reply is on its way, or null */
  busy: string | null;
  usage: ChatUsageTotal;
  send: (mode: string, input: SendInput, onBlock: (block: ChatBlock) => BlockOutcome | void) => Promise<void>;
  stop: () => void;
  newChat: (mode: string) => void;
  /** a message from the tool itself (no Claude call) */
  say: (mode: string, text: string, opts?: { bad?: boolean; asUser?: boolean; file?: string }) => void;
  listSessions: (mode: string) => Promise<ChatSessionSummary[]>;
  openSession: (mode: string, id: string) => Promise<void>;
  rate: (mode: string, messageId: string, rating: "up" | "down" | null) => Promise<void>;
  /** mark a reply as applied again (from a reopened thread) */
  markApplied: (mode: string, messageId: string, outcome: BlockOutcome) => void;
}

let seq = 0;
const nextId = () => `m${Date.now().toString(36)}${(seq++).toString(36)}`;

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string; detail?: { message?: string } | string };
    if (typeof body.message === "string") return body.message;
    if (body.detail && typeof body.detail === "object" && typeof body.detail.message === "string") {
      return body.detail.message;
    }
  } catch {
    // not JSON
  }
  if (res.status === 403) return "You don't have access to this AI tool.";
  return `Claude could not answer (HTTP ${res.status}). Try again.`;
}

export function useAiChat({ url, tool }: UseAiChatOptions): AiChatState {
  const getAccessToken = useAccessToken();
  const [threads, setThreads] = useState<Record<string, Thread>>({});
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const [busy, setBusy] = useState<string | null>(null);
  const [usage, setUsage] = useState<ChatUsageTotal>({ calls: 0, usd: 0 });
  const abortRef = useRef<AbortController | null>(null);
  // leaving the page stops a reply on its way (and the Claude call behind it)
  useEffect(() => () => abortRef.current?.abort(), []);

  // the models on offer, and the person's choice (kept per tool in this browser)
  const tools = useAiTools(url);
  const models = tools.data?.models ?? [];
  const storeKey = `ai-chat-model:${tool}`;
  const [chosen, setChosen] = useState<string | null>(() => localStorage.getItem(storeKey));
  const model = models.some((m) => m.id === chosen) ? chosen : (tools.data?.default_model ?? null);
  const setModel = useCallback(
    (id: string) => {
      setChosen(id);
      localStorage.setItem(storeKey, id);
    },
    [storeKey],
  );

  const update = useCallback((mode: string, fn: (t: Thread) => Thread) => {
    setThreads((all) => ({ ...all, [mode]: fn(all[mode] ?? { messages: [], sessionId: null }) }));
  }, []);
  const patchMsg = useCallback(
    (mode: string, id: string, fn: (m: ChatMessage) => ChatMessage) =>
      update(mode, (t) => ({ ...t, messages: t.messages.map((m) => (m.id === id ? fn(m) : m)) })),
    [update],
  );

  const say = useCallback<AiChatState["say"]>(
    (mode, text, opts = {}) =>
      update(mode, (t) => ({
        ...t,
        messages: [
          ...t.messages,
          { id: nextId(), role: opts.asUser ? "user" : "assistant", text, bad: opts.bad, local: true, file: opts.file },
        ],
      })),
    [update],
  );

  const send = useCallback<AiChatState["send"]>(
    async (mode, input, onBlock) => {
      if (abortRef.current) return;
      const thread = threadsRef.current[mode] ?? { messages: [], sessionId: null };
      const userMsg: ChatMessage = {
        id: nextId(),
        role: "user",
        text: input.text,
        ctx: input.attachment?.text,
        file: input.attachment?.name,
        imgs: input.images?.map((i) => i.url),
      };
      const replyId = nextId();
      update(mode, (t) => ({
        ...t,
        messages: [...t.messages, userMsg, { id: replyId, role: "assistant", text: "", streaming: true }],
      }));
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setBusy(mode);

      let text = "";
      let flushTimer: ReturnType<typeof setTimeout> | null = null;
      const flush = () => {
        flushTimer = null;
        const shown = text;
        patchMsg(mode, replyId, (m) => ({ ...m, text: shown, status: undefined }));
      };
      let outcome: BlockOutcome = {};
      let lastBlock: ChatBlock | undefined;
      let failure: string | null = null;

      try {
        const res = await fetchWithReauth(
          `${url}/chat`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
            // the server keeps the conversation: only the new message and the thread's id
            body: JSON.stringify({
              tool,
              mode,
              prompt: input.text,
              attachment: input.attachment,
              context: input.context,
              images: (input.images ?? []).map((i) => ({ media_type: i.media_type, data: i.data })),
              session_id: thread.sessionId,
              ...(model ? { model } : {}),
              ...(input.state !== undefined ? { state: input.state, focus: input.focus ?? [] } : {}),
            }),
            signal: ctrl.signal,
          },
          await getAccessToken(),
        );
        if (!res.ok) {
          failure = await errorMessage(res);
        } else {
          const end = await readChatStream(res, (e) => {
            if (ctrl.signal.aborted) return; // stopped: what's still buffered changes nothing
            if (e.type === "token") {
              text += e.text;
              if (!flushTimer) flushTimer = setTimeout(flush, 50);
            } else if (e.type === "tool") {
              patchMsg(mode, replyId, (m) => ({ ...m, status: e.label }));
            } else if (e.type === "block" || e.type === "change" || e.type === "options") {
              // changes and options are handled like result blocks (the workspace puts a change through undo)
              lastBlock =
                e.type === "change"
                  ? { kind: "change", data: { by: e.by, label: e.label, base: e.base, steps: e.steps } }
                  : e.type === "options"
                    ? { kind: "options", data: { options: e.options } }
                    : { kind: e.kind, data: e.data };
              try {
                outcome = onBlock(lastBlock) || {};
              } catch (err) {
                outcome = { checks: `Couldn't use the result (${err instanceof Error ? err.message : String(err)}). Ask again.` };
              }
            } else if (e.type === "usage") {
              setUsage((u) => ({ calls: u.calls + 1, usd: u.usd + (e.cost_usd || 0) }));
            } else if (e.type === "error") {
              failure = e.message;
            } else if (e.type === "done") {
              text = e.text || text;
              const sessionId = e.session_id;
              const turn = e.turn ?? undefined;
              if (sessionId) update(mode, (t) => ({ ...t, sessionId }));
              patchMsg(mode, replyId, (m) => ({ ...m, turn }));
            }
          });
          if (end === "incomplete" && !failure) failure = "The answer stopped before it finished. Try again.";
        }
      } catch (err) {
        if ((err as Error)?.name === "AbortError") {
          if (!text) text = "Stopped.";
        } else {
          failure = "Could not reach the AI service. Check your connection and try again.";
        }
      } finally {
        if (flushTimer) clearTimeout(flushTimer);
        abortRef.current = null;
        setBusy(null);
      }
      const finalText = text.trim();
      patchMsg(mode, replyId, (m) =>
        failure
          ? { ...m, streaming: false, status: undefined, bad: true, text: finalText ? `${finalText}\n\n${failure}` : failure }
          : {
              ...m,
              streaming: false,
              status: undefined,
              text: finalText || (outcome.applied ? "Done." : "…"),
              applied: outcome.applied,
              checks: outcome.checks,
              block: lastBlock,
            },
      );
    },
    [getAccessToken, model, patchMsg, tool, update, url],
  );

  const stop = useCallback(() => abortRef.current?.abort(), []);

  const newChat = useCallback(
    (mode: string) => {
      if (busy === mode) abortRef.current?.abort();
      update(mode, () => ({ messages: [], sessionId: null }));
    },
    [busy, update],
  );

  const listSessions = useCallback<AiChatState["listSessions"]>(
    async (mode) => {
      const r = await authedGet<{ sessions: ChatSessionSummary[] }>(
        `${url}/sessions?tool=${encodeURIComponent(tool)}&mode=${encodeURIComponent(mode)}`,
        await getAccessToken(),
      );
      return r.sessions;
    },
    [getAccessToken, tool, url],
  );

  const openSession = useCallback<AiChatState["openSession"]>(
    async (mode, id) => {
      // a reply still coming in belongs to the chat being left: stop it, so it can't
      // write its thread over this one or change the work
      if (busy === mode) abortRef.current?.abort();
      const s = await authedGet<ChatSession>(
        `${url}/sessions/${encodeURIComponent(id)}?tool=${encodeURIComponent(tool)}`,
        await getAccessToken(),
      );
      const messages: ChatMessage[] = [];
      s.turns.forEach((t, i) => {
        messages.push({ id: nextId(), role: "user", text: t.prompt, file: t.attachment?.name });
        const b = t.blocks.find((x) => !x.dropped && x.data !== undefined);
        messages.push({
          id: nextId(),
          role: "assistant",
          text: t.text || "…",
          turn: t.n ?? i,
          rating: t.rating,
          block: b ? { kind: b.kind, data: b.data } : undefined,
        });
      });
      update(mode, () => ({ messages, sessionId: s.id }));
    },
    [busy, getAccessToken, tool, update, url],
  );

  const rate = useCallback<AiChatState["rate"]>(
    async (mode, messageId, rating) => {
      const t = threadsRef.current[mode];
      const msg = t?.messages.find((m) => m.id === messageId);
      if (!t?.sessionId || msg?.turn === undefined) return;
      patchMsg(mode, messageId, (m) => ({ ...m, rating }));
      try {
        await authedPut(
          `${url}/sessions/${encodeURIComponent(t.sessionId)}/turns/${msg.turn}/rating?tool=${encodeURIComponent(tool)}`,
          await getAccessToken(),
          {
          rating,
        });
      } catch {
        patchMsg(mode, messageId, (m) => ({ ...m, rating: msg.rating ?? null }));
      }
    },
    [getAccessToken, patchMsg, tool, url],
  );

  const markApplied = useCallback<AiChatState["markApplied"]>(
    (mode, messageId, outcome) => patchMsg(mode, messageId, (m) => ({ ...m, applied: outcome.applied, checks: outcome.checks })),
    [patchMsg],
  );

  const messages = useCallback((mode: string) => threads[mode]?.messages ?? [], [threads]);

  return { models, model, setModel, messages, busy, usage, send, stop, newChat, say, listSessions, openSession, rate, markApplied };
}
