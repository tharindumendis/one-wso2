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

// The shared AI chat panel: mode switch, messages, Recent chats, ratings and the
// composer. Any Marketing Ops tool embeds it with its own modes (see ./types.ts) and
// turns the composer text plus its attachments into a SendInput (onSend).

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  InputBase,
  ListItemText,
  Menu,
  MenuItem,
  Select,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  alpha,
} from "@wso2/oxygen-ui";
import {
  ArrowUp,
  Check,
  History,
  Paperclip,
  Plus,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
} from "@wso2/oxygen-ui-icons-react";
import Markdown from "./Markdown";
import type { AiChatState } from "./useAiChat";
import type { ChatMessage, ChatModeDef, ChatSessionSummary } from "./types";

export interface AiChatProps {
  chat: AiChatState;
  modes: ChatModeDef[];
  mode: string;
  onModeChange: (mode: string) => void;
  /** turn the typed text (and the tool's attachments) into a request; false keeps the text */
  onSend: (text: string) => boolean | void;
  /** attachments are waiting, so an empty message may be sent */
  hasAttachments?: boolean;
  /** chips for the tool's attachments, shown above the text box */
  attachments?: ReactNode;
  /** files picked, dropped or pasted */
  onFiles?: (files: File[]) => void;
  accept?: string;
  attachTitle?: string;
  /** extra content under the starters (e.g. saved templates) */
  emptyExtra?: ReactNode;
  /** extra action under an assistant reply */
  messageAction?: (m: ChatMessage) => ReactNode;
  /** called with the text box, so the tool can focus it */
  inputRef?: React.RefObject<HTMLTextAreaElement | null>;
  draft?: string;
  onDraftChange?: (v: string) => void;
}

function UserBubble({ m }: { m: ChatMessage }) {
  return (
    <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
      <Box
        sx={{
          maxWidth: "88%",
          px: 1.5,
          py: 1,
          borderRadius: 2,
          borderBottomRightRadius: 4,
          bgcolor: "action.hover",
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
        }}
      >
        {m.file && (
          <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", mb: 0.5, color: "text.secondary" }}>
            <Paperclip size={12} />
            <Typography variant="caption">{m.file}</Typography>
          </Stack>
        )}
        {m.imgs && m.imgs.length > 0 && (
          <Stack direction="row" spacing={0.75} sx={{ mb: 0.75, flexWrap: "wrap" }}>
            {m.imgs.map((u, k) => (
              <Box
                key={k}
                component="img"
                src={u}
                alt=""
                sx={{ width: 56, height: 56, objectFit: "cover", borderRadius: 1, border: 1, borderColor: "divider" }}
              />
            ))}
          </Stack>
        )}
        <Typography variant="body2">{m.text}</Typography>
      </Box>
    </Box>
  );
}

function AssistantBubble({
  m,
  mode,
  busyLabel,
  chat,
  action,
}: {
  m: ChatMessage;
  mode: string;
  busyLabel?: string;
  chat: AiChatState;
  action?: ReactNode;
}) {
  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
      <Box
        sx={(t) => ({
          mt: 0.25,
          width: 24,
          height: 24,
          flexShrink: 0,
          borderRadius: "50%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "primary.main",
          bgcolor: alpha(t.palette.primary.main, 0.12),
        })}
      >
        {m.streaming && !m.text ? <CircularProgress size={12} /> : <Sparkles size={14} />}
      </Box>
      <Box sx={{ minWidth: 0, flex: 1, color: m.bad ? "error.main" : "text.primary", wordBreak: "break-word" }}>
        {m.text ? (
          m.local || m.bad ? (
            <Typography variant="body2" sx={{ whiteSpace: "pre-wrap", lineHeight: 1.6 }}>
              {m.text}
            </Typography>
          ) : (
            <Markdown text={m.text} />
          )
        ) : null}
        {m.streaming && (
          <Typography variant="caption" color="text.secondary">
            {m.status || (m.text ? "Writing…" : busyLabel || "Thinking…")}
          </Typography>
        )}
        {!m.streaming && m.applied && (
          <Chip
            size="small"
            color="success"
            variant="outlined"
            icon={<Check size={12} />}
            label="Applied"
            sx={{ mt: 0.5 }}
          />
        )}
        {m.checks && (
          <Typography variant="caption" component="p" sx={{ mt: 0.75, color: "warning.main", whiteSpace: "pre-wrap" }}>
            {m.checks}
          </Typography>
        )}
        {!m.streaming && (action || m.turn !== undefined) && (
          <Stack direction="row" spacing={0.5} sx={{ mt: 0.5, alignItems: "center" }}>
            {action}
            {m.turn !== undefined && (
              <>
                <Tooltip title="Good answer">
                  <IconButton
                    size="small"
                    color={m.rating === "up" ? "primary" : "default"}
                    onClick={() => chat.rate(mode, m.id, m.rating === "up" ? null : "up")}
                  >
                    <ThumbsUp size={14} />
                  </IconButton>
                </Tooltip>
                <Tooltip title="Bad answer">
                  <IconButton
                    size="small"
                    color={m.rating === "down" ? "primary" : "default"}
                    onClick={() => chat.rate(mode, m.id, m.rating === "down" ? null : "down")}
                  >
                    <ThumbsDown size={14} />
                  </IconButton>
                </Tooltip>
              </>
            )}
          </Stack>
        )}
      </Box>
    </Stack>
  );
}

export function AiChat({
  chat,
  modes,
  mode,
  onModeChange,
  onSend,
  hasAttachments = false,
  attachments,
  onFiles,
  accept,
  attachTitle = "Attach a file",
  emptyExtra,
  messageAction,
  inputRef,
  draft: draftProp,
  onDraftChange,
}: AiChatProps) {
  const def = modes.find((m) => m.id === mode) ?? modes[0];
  const messages = chat.messages(mode);
  const [ownDraft, setOwnDraft] = useState("");
  const draft = draftProp ?? ownDraft;
  const setDraft = onDraftChange ?? setOwnDraft;
  const localRef = useRef<HTMLTextAreaElement | null>(null);
  const taRef = inputRef ?? localRef;
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [historyAnchor, setHistoryAnchor] = useState<HTMLElement | null>(null);
  const [sessions, setSessions] = useState<ChatSessionSummary[] | null>(null);
  const [sessionsError, setSessionsError] = useState(false);
  const busy = chat.busy !== null;

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const submit = () => {
    if (busy) return;
    if (!draft.trim() && !hasAttachments) return;
    if (onSend(draft.trim()) !== false) setDraft("");
  };

  const openHistory = async (el: HTMLElement) => {
    setHistoryAnchor(el);
    setSessions(null);
    setSessionsError(false);
    try {
      setSessions(await chat.listSessions(mode));
    } catch {
      setSessionsError(true);
    }
  };

  return (
    <Stack sx={{ height: "100%", minHeight: 0 }}>
      {/* header: modes, recent chats, new chat */}
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", px: 1.5, py: 1, borderBottom: 1, borderColor: "divider" }}>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={mode}
          onChange={(_e, v: string | null) => v && onModeChange(v)}
          sx={{ flexWrap: "wrap", "& .MuiToggleButton-root": { px: 1, py: 0.25, fontSize: 12, textTransform: "none" } }}
        >
          {modes.map((m) => (
            <ToggleButton key={m.id} value={m.id}>
              {m.label}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Box sx={{ flex: 1 }} />
        <Tooltip title="Recent chats">
          <IconButton size="small" onClick={(e) => openHistory(e.currentTarget)}>
            <History size={16} />
          </IconButton>
        </Tooltip>
        <Tooltip title="New chat">
          <span>
            <IconButton size="small" disabled={!messages.length} onClick={() => chat.newChat(mode)}>
              <Plus size={16} />
            </IconButton>
          </span>
        </Tooltip>
        <Menu anchorEl={historyAnchor} open={!!historyAnchor} onClose={() => setHistoryAnchor(null)}>
          {sessions === null && !sessionsError && (
            <MenuItem disabled>
              <CircularProgress size={14} sx={{ mr: 1 }} /> Loading…
            </MenuItem>
          )}
          {sessionsError && <MenuItem disabled>Couldn't load your chats.</MenuItem>}
          {sessions?.length === 0 && <MenuItem disabled>No saved chats yet.</MenuItem>}
          {sessions?.map((s) => (
            <MenuItem
              key={s.id}
              onClick={async () => {
                setHistoryAnchor(null);
                try {
                  await chat.openSession(mode, s.id);
                } catch {
                  chat.say(mode, "Couldn't open that chat.", { bad: true });
                }
              }}
              sx={{ maxWidth: 340 }}
            >
              <ListItemText
                primary={s.title}
                secondary={`${new Date(s.updated_at).toLocaleString()} · ${s.turn_count} turn${s.turn_count === 1 ? "" : "s"}`}
                slotProps={{ primary: { noWrap: true, variant: "body2" }, secondary: { variant: "caption" } }}
              />
            </MenuItem>
          ))}
        </Menu>
      </Stack>

      {/* messages */}
      <Stack spacing={1.5} sx={{ flex: 1, minHeight: 0, overflowY: "auto", px: 1.5, py: 2 }}>
        {messages.length === 0 && (
          <Stack spacing={1.25}>
            {def.intro && (
              <Typography variant="body2" color="text.secondary" component="div" sx={{ lineHeight: 1.6 }}>
                {def.intro}
              </Typography>
            )}
            {def.starters?.map((s) => (
              <Button
                key={s}
                variant="outlined"
                color="inherit"
                size="small"
                onClick={() => {
                  setDraft(s);
                  taRef.current?.focus();
                }}
                sx={{ justifyContent: "flex-start", textAlign: "left", textTransform: "none", borderColor: "divider", fontWeight: 400 }}
              >
                {s}
              </Button>
            ))}
            {emptyExtra}
          </Stack>
        )}
        {messages.map((m) =>
          m.role === "user" ? (
            <UserBubble key={m.id} m={m} />
          ) : (
            <AssistantBubble
              key={m.id}
              m={m}
              mode={mode}
              busyLabel={def.busyLabel}
              chat={chat}
              action={messageAction?.(m)}
            />
          ),
        )}
        <div ref={endRef} />
      </Stack>

      {/* composer */}
      <Box sx={{ p: 1.5, borderTop: 1, borderColor: "divider" }}>
        <Box
          onDragOver={(e) => onFiles && e.preventDefault()}
          onDrop={(e) => {
            if (!onFiles) return;
            e.preventDefault();
            onFiles(Array.from(e.dataTransfer.files || []));
          }}
          onPaste={(e) => {
            if (!onFiles) return;
            const files = Array.from(e.clipboardData?.files || []);
            if (!files.length) return;
            e.preventDefault();
            onFiles(files);
          }}
          sx={(t) => ({
            border: 1,
            borderColor: "divider",
            borderRadius: 2,
            "&:focus-within": { borderColor: alpha(t.palette.primary.main, 0.7) },
          })}
        >
          {attachments && <Box sx={{ px: 1, pt: 1 }}>{attachments}</Box>}
          <InputBase
            inputRef={taRef}
            multiline
            minRows={2}
            maxRows={8}
            fullWidth
            placeholder={def.placeholder}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            sx={{ px: 1.5, pt: 1, fontSize: 14 }}
          />
          <Stack direction="row" spacing={0.5} sx={{ alignItems: "center", px: 1, pb: 1 }}>
            {onFiles && (
              <>
                <Tooltip title={attachTitle}>
                  <IconButton size="small" onClick={() => fileRef.current?.click()}>
                    <Paperclip size={16} />
                  </IconButton>
                </Tooltip>
                <input
                  ref={fileRef}
                  type="file"
                  multiple
                  accept={accept}
                  hidden
                  onChange={(e) => {
                    onFiles(Array.from(e.target.files || []));
                    e.target.value = "";
                  }}
                />
              </>
            )}
            <Box sx={{ flex: 1 }} />
            <Stack direction="row" sx={{ alignItems: "center", gap: 1.5, pr: 1 }}>
              {chat.usage.calls > 0 && (
                <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: "nowrap" }}>
                  {chat.usage.calls} AI call{chat.usage.calls === 1 ? "" : "s"} · ${chat.usage.usd.toFixed(3)}
                </Typography>
              )}
              {chat.models.length > 1 && chat.model && (
                <Select
                  size="small"
                  variant="standard"
                  disableUnderline
                  value={chat.model}
                  disabled={busy}
                  onChange={(e) => chat.setModel(String(e.target.value))}
                  inputProps={{ "aria-label": "Model" }}
                  sx={{
                    fontSize: 12,
                    "& .MuiSelect-select": { py: 0.25, color: "text.secondary" },
                    "& .MuiSelect-icon": { color: "text.secondary" },
                  }}
                >
                  {chat.models.map((m) => (
                    <MenuItem key={m.id} value={m.id} sx={{ fontSize: 13 }}>
                      {m.name}
                    </MenuItem>
                  ))}
                </Select>
              )}
            </Stack>
            {busy ? (
              <Tooltip title="Stop">
                <IconButton size="small" onClick={chat.stop} sx={{ bgcolor: "text.primary", color: "background.paper", "&:hover": { bgcolor: "text.secondary" } }}>
                  <Square size={12} fill="currentColor" />
                </IconButton>
              </Tooltip>
            ) : (
              <Tooltip title="Send (Enter)">
                <span>
                  <IconButton
                    size="small"
                    color="primary"
                    disabled={!draft.trim() && !hasAttachments}
                    onClick={submit}
                    sx={{ bgcolor: "primary.main", color: "primary.contrastText", "&:hover": { bgcolor: "primary.dark" } }}
                  >
                    <ArrowUp size={16} />
                  </IconButton>
                </span>
              </Tooltip>
            )}
          </Stack>
        </Box>
        {def.hint && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.75 }}>
            {def.hint}
          </Typography>
        )}
      </Box>
    </Stack>
  );
}
