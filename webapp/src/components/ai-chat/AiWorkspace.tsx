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

// An AI tool's page: the shared chat beside the tool's own work area. The tool describes
// itself once (AiToolDef): its modes, how a message is built from the work, and how a
// result changes the work. The workspace does the rest: the chat, attachments, Apply,
// and putting every result through the work's undo history.

import { useCallback, useRef, useState, type ReactNode } from "react";
import { Box, Button, Card, Chip, IconButton, Stack } from "@wso2/oxygen-ui";
import { Check, Paperclip, X } from "@wso2/oxygen-ui-icons-react";
import { AiChat } from "./AiChat";
import { useAiChat } from "./useAiChat";
import { readImage, type WorkImage } from "./images";
import type { WorkHistory } from "./useWorkHistory";
import { applyChange, diffPaths, type Change } from "./changes";
import type { BlockOutcome, ChatBlock, ChatMessage, ChatModeDef, SendInput } from "./types";

/** Files the tool takes in the composer. Images are read here; other files by the tool. */
export interface AiToolFiles<F> {
  accept: string;
  /** the attach button's tooltip */
  title: string;
  /** larger files are refused (images aside) */
  maxBytes?: number;
  /** how many files a message carries; a new file replaces the oldest (default 1) */
  max?: number;
  /** read a file the person attached; throw an Error whose message they should see */
  read: (f: File) => Promise<F>;
  /** the file's chip text */
  label: (f: F) => string;
  /** the mode to switch to once this file is attached */
  modeFor?: (f: F, mode: string) => string;
  /** reference images: how many, and the modes that send them (the first is switched to) */
  images?: { max: number; modes: string[] };
}

/** What the composer holds when the person presses send. */
export interface SendRequest<W, F> {
  mode: string;
  text: string;
  files: F[];
  images: WorkImage[];
  /** the work as it is now; the result is applied onto this */
  work: W;
  /** the conversation so far in this mode */
  earlier: ChatMessage[];
}

/** A message for Claude (with data the tool wants back in apply), or a reply made in code. */
export type Prepared<M> = { input: SendInput; meta?: M } | { reply: string };

/** What a result did: the new work (one undo step) and notes for the reply. */
export interface ApplyResult<W> extends BlockOutcome {
  work?: W;
}

/** The tool's state for the AI (the AI tools contract): what is sent and changed, and back.
 *  Applying a change, the skip rule and undo are the workspace's. */
export interface AiStateAdapter<W, M = undefined> {
  /** the state sent to the server and changed by steps (JSON, ids on list items) */
  toState: (work: W) => unknown;
  /** the work again, from a changed state and the work it was made from */
  fromState: (state: unknown, prev: W) => W;
  /** code's safety nets on Claude's change before it applies (e.g. rebranding its text, cleaning
   *  HTML), with notes for the reply; throw an Error whose message the person should see to refuse it */
  fixChange?: (change: Change) => { change: Change; notes?: string[] };
  /** once a change applied: notes shown under the reply, and screen updates */
  applied?: (before: unknown, after: unknown, meta?: M) => string[];
}

export interface AiToolDef<W, F = never, M = undefined> {
  /** the tool's id on the server ("email_builder") */
  id: string;
  /** the AI routes, marketingOpsServiceUrls.aiChat (/api/ai) */
  url: string;
  modes: ChatModeDef[];
  files?: AiToolFiles<F>;
  /** build the message; null keeps the text in the composer and sends nothing */
  prepare: (req: SendRequest<W, F>) => Prepared<M> | null;
  /** what a result block does to the work (meta is absent when applied from a reopened thread) */
  apply: (mode: string, block: ChatBlock, work: W, meta?: M) => ApplyResult<W>;
  /** whether a reply's result can be applied again (default: any result) */
  canApply?: (block: ChatBlock) => boolean;
  /** the state, for modes with `state`: their `change` results are applied by the workspace */
  state?: AiStateAdapter<W, M>;
}

/** What the workspace needs of the tool's work: to read it, and to change it. useWorkHistory
 *  gives both with undo; a tool that keeps its own state passes its own (e.g. its own undo). */
export type WorkTarget<W> = Pick<WorkHistory<W>, "current" | "replace">;

export interface AiWorkspaceProps<W, F, M> {
  tool: AiToolDef<W, F, M>;
  history: WorkTarget<W>;
  mode: string;
  onModeChange: (mode: string) => void;
  draft?: string;
  onDraftChange?: (v: string) => void;
  /** problems with attached files */
  onNotice?: (text: string, bad?: boolean) => void;
  /** the tool's own content above the composer's attachments */
  composerExtra?: ReactNode;
  /** the tool's own content under the starters */
  emptyExtra?: ReactNode;
  /** split: the chat on the left, the work area on the right */
  layout?: "split";
  /** the work area */
  children: ReactNode;
}

export function AiWorkspace<W, F = never, M = undefined>({
  tool,
  history,
  mode,
  onModeChange,
  draft,
  onDraftChange,
  onNotice,
  composerExtra,
  emptyExtra,
  children,
}: AiWorkspaceProps<W, F, M>) {
  const chat = useAiChat({ url: tool.url, tool: tool.id });
  const [files, setFiles] = useState<F[]>([]);
  const [images, setImages] = useState<WorkImage[]>([]);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const cfg = tool.files;
  const notice = useCallback((text: string, bad?: boolean) => onNotice?.(text, bad), [onNotice]);

  /**
   * Claude's change, applied to the work as it is now: steps on parts the person changed
   * since the request (sent = the state then) are skipped. One labelled undo step.
   */
  const runChange = (data: Change, sent?: unknown, meta?: M): BlockOutcome => {
    const adapter = tool.state;
    const live = history.current();
    if (!adapter || live === null) return { applied: false };
    let change = data;
    let fixed: string[] = [];
    if (adapter.fixChange) {
      try {
        const f = adapter.fixChange(data);
        change = f.change;
        fixed = f.notes ?? [];
      } catch (e) {
        return { applied: false, checks: e instanceof Error ? e.message : String(e) };
      }
    }
    const now = adapter.toState(live);
    const person = sent === undefined ? [] : diffPaths(sent, now);
    let r;
    try {
      r = applyChange(now, change, person);
    } catch (e) {
      return { applied: false, checks: `This change no longer fits the work (${e instanceof Error ? e.message : String(e)}).` };
    }
    const skipped = r.skipped.length
      ? `Left out ${r.skipped.length === 1 ? "1 step" : `${r.skipped.length} steps`} on parts you changed meanwhile.`
      : "";
    if (!r.applied.length) return { applied: false, checks: skipped || undefined };
    history.replace(adapter.fromState(r.state, live), false, `Claude: ${change.label}`);
    const notes = [...fixed, ...(adapter.applied?.(now, r.state, meta) ?? []), skipped].filter(Boolean);
    return { applied: true, checks: notes.join("\n") || undefined };
  };

  /** a result through the work's history, as the outcome shown under the reply */
  const runApply = (m: string, block: ChatBlock, work: W, meta?: M, sent?: unknown): BlockOutcome => {
    if (block.kind === "change") return runChange(block.data as Change, sent, meta);
    const r = tool.apply(m, block, work, meta);
    if (r.work !== undefined) history.replace(r.work, false);
    return { applied: r.applied ?? (r.work !== undefined ? true : undefined), checks: r.checks };
  };

  const onSend = (text: string): boolean => {
    const work = history.current();
    if (work === null || chat.busy) return false;
    const p = tool.prepare({ mode, text, files, images, work, earlier: chat.messages(mode) });
    if (!p) return false;
    if ("reply" in p) {
      chat.say(mode, text, { asUser: true });
      chat.say(mode, p.reply);
      return true;
    }
    setFiles([]);
    setImages([]);
    const withState = tool.state && tool.modes.find((d) => d.id === mode)?.state;
    const sent = withState ? tool.state!.toState(work) : undefined;
    const input = sent === undefined ? p.input : { ...p.input, state: sent };
    void chat.send(mode, input, (b) => runApply(mode, b, work, p.meta, sent));
    return true;
  };

  const reapply = (m: ChatMessage) => {
    const work = history.current();
    if (!m.block || work === null) return;
    chat.markApplied(mode, m.id, runApply(mode, m.block, work));
  };

  const onFiles = async (list: File[]) => {
    if (!cfg) return;
    let count = images.length;
    let m = mode;
    for (const f of list) {
      if (cfg.images && /^image\//.test(f.type)) {
        const { max, modes } = cfg.images;
        if (count >= max) {
          notice(`Up to ${max} reference images per message.`, true);
          continue;
        }
        try {
          const im = await readImage(f);
          count += 1;
          setImages((l) => [...l, im].slice(0, max));
          if (modes[0] && modes[0] !== m) onModeChange((m = modes[0]));
        } catch {
          notice(`Couldn't read ${f.name || "that image"}.`, true);
        }
        continue;
      }
      if (cfg.maxBytes && f.size > cfg.maxBytes) {
        notice(`That file is too large (max ${Math.round(cfg.maxBytes / 1e6)} MB).`, true);
        continue;
      }
      try {
        const x = await cfg.read(f);
        const max = cfg.max ?? 1;
        setFiles((l) => [...l, x].slice(-max));
        const next = cfg.modeFor?.(x, m);
        if (next && next !== m) onModeChange((m = next));
      } catch (e) {
        notice(e instanceof Error ? e.message : `Couldn't read ${f.name}.`, true);
      }
    }
    inputRef.current?.focus();
  };

  const imagesSent = !!cfg?.images && cfg.images.modes.includes(mode) && images.length > 0;
  const attachments =
    composerExtra || images.length > 0 || files.length > 0 ? (
      <Stack spacing={1}>
        {composerExtra}
        {images.length > 0 && (
          <Stack direction="row" spacing={1}>
            {images.map((im, k) => (
              <Box key={k} sx={{ position: "relative" }}>
                <Box
                  component="img"
                  src={im.url}
                  alt={im.name}
                  title={im.name}
                  sx={{ width: 48, height: 48, objectFit: "cover", borderRadius: 1, border: 1, borderColor: "divider" }}
                />
                <IconButton
                  size="small"
                  aria-label="Remove image"
                  onClick={() => setImages((l) => l.filter((_, j) => j !== k))}
                  sx={{ position: "absolute", top: -8, right: -8, p: 0.25, bgcolor: "background.paper", border: 1, borderColor: "divider" }}
                >
                  <X size={10} />
                </IconButton>
              </Box>
            ))}
          </Stack>
        )}
        {cfg &&
          files.map((f, k) => (
            <Chip
              key={k}
              size="small"
              icon={<Paperclip size={12} />}
              label={cfg.label(f)}
              onDelete={() => setFiles((l) => l.filter((_, j) => j !== k))}
              sx={{ alignSelf: "flex-start", maxWidth: "100%" }}
            />
          ))}
      </Stack>
    ) : undefined;

  return (
    <Card
      variant="outlined"
      sx={{ display: "flex", flexDirection: { xs: "column", lg: "row" }, height: { lg: "calc(100vh - 210px)" }, minHeight: 640 }}
    >
      <Box
        sx={{
          width: { lg: 400 },
          flexShrink: 0,
          borderRight: { lg: 1 },
          borderBottom: { xs: 1, lg: 0 },
          borderColor: "divider",
          minHeight: 0,
          height: { xs: 520, lg: "auto" },
        }}
      >
        <AiChat
          chat={chat}
          modes={tool.modes}
          mode={mode}
          onModeChange={onModeChange}
          onSend={onSend}
          hasAttachments={files.length > 0 || imagesSent}
          attachments={attachments}
          onFiles={cfg ? (fs) => void onFiles(fs) : undefined}
          accept={cfg?.accept}
          attachTitle={cfg?.title}
          emptyExtra={emptyExtra}
          inputRef={inputRef}
          draft={draft}
          onDraftChange={onDraftChange}
          messageAction={(m) =>
            m.block && !m.applied && (tool.canApply?.(m.block) ?? true) ? (
              <Button size="small" startIcon={<Check size={14} />} onClick={() => reapply(m)}>
                Apply
              </Button>
            ) : null
          }
        />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>{children}</Box>
    </Card>
  );
}
