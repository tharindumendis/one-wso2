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

// Header & footer pairs: the "View online" label and the footer texts, saved by name.
// Everyone sees and applies every pair; only its owner edits or deletes it; anyone can
// duplicate one and edit the copy. While a pair is being edited the canvas unlocks
// "View online" and the footer texts, and Save writes them back to the pair.

import { useState } from "react";
import { Box, Button, Divider, ListSubheader, MenuItem, Select, Stack, TextField, Tooltip, Typography } from "@wso2/oxygen-ui";
import { Copy, Pencil, Plus, RotateCcw, Trash2, X } from "@wso2/oxygen-ui-icons-react";
import {
  emailBuilderError,
  useDeletePair,
  useDuplicatePair,
  useHeaderFooters,
  useSavePair,
  type HeaderFooterPair,
} from "../../api/useEmailBuilder";
import type { Chrome, Doc } from "./engine/engine";

/** A pair as the engine's chrome (what the email renders). */
function pairToChrome(p: HeaderFooterPair): Chrome {
  const c: Chrome = {};
  if (p.header.voHide) c.voHide = true;
  if (p.header.voLabel != null && p.header.voLabel !== "") c.voLabel = p.header.voLabel;
  if (Object.keys(p.footer.foot || {}).length) c.foot = { ...p.footer.foot };
  return c;
}

function chromeToPair(c: Chrome | undefined) {
  return {
    header: { voHide: c?.voHide || undefined, voLabel: c?.voLabel ?? undefined },
    footer: { foot: { ...(c?.foot || {}) } },
  };
}

interface Props {
  doc: Doc;
  /** the pair applied to the email ("" = the template's own) */
  pairId: string;
  onPairChange: (id: string) => void;
  /** the pair being edited (canvas unlocked), or null */
  editingId: string | null;
  onEditingChange: (id: string | null) => void;
  /** change the email's chrome (undoable) */
  setChrome: (fn: (c: Chrome | undefined) => Chrome | undefined) => void;
  onClose: () => void;
  notify: (text: string, bad?: boolean) => void;
}

export function HeaderFooterBar({ doc, pairId, onPairChange, editingId, onEditingChange, setChrome, onClose, notify }: Props) {
  const pairs = useHeaderFooters();
  const save = useSavePair();
  const duplicate = useDuplicatePair();
  const remove = useDeletePair();
  const [naming, setNaming] = useState<string | null>(null);
  const [rename, setRename] = useState("");
  const list = pairs.data ?? [];
  const current = list.find((p) => p.id === pairId);
  const editing = editingId ? list.find((p) => p.id === editingId) : undefined;
  const mine = list.filter((p) => p.mine);
  const others = list.filter((p) => !p.mine);
  const busy = save.isPending || duplicate.isPending || remove.isPending;

  const apply = (id: string) => {
    onEditingChange(null);
    onPairChange(id);
    const p = list.find((x) => x.id === id);
    setChrome(() => (p ? pairToChrome(p) : undefined));
  };

  const startEdit = (p: HeaderFooterPair) => {
    setRename(p.name);
    onEditingChange(p.id);
  };

  const saveEdit = async () => {
    if (!editing) return;
    try {
      await save.mutateAsync({ id: editing.id, name: rename.trim() || editing.name, ...chromeToPair(doc.chrome) });
      onEditingChange(null);
      notify(`Saved "${rename.trim() || editing.name}".`);
    } catch (e) {
      notify(emailBuilderError(e), true);
    }
  };

  const create = async () => {
    const name = (naming || "").trim();
    if (!name) return;
    try {
      const p = await save.mutateAsync({ name, ...chromeToPair(doc.chrome) });
      setNaming(null);
      onPairChange(p.id);
      startEdit(p);
    } catch (e) {
      notify(emailBuilderError(e), true);
    }
  };

  const dup = async (p: HeaderFooterPair) => {
    try {
      const copy = await duplicate.mutateAsync(p.id);
      onPairChange(copy.id);
      setChrome(() => pairToChrome(copy));
      startEdit(copy);
    } catch (e) {
      notify(emailBuilderError(e), true);
    }
  };

  const del = async (p: HeaderFooterPair) => {
    if (!window.confirm(`Delete "${p.name}" for everyone?`)) return;
    try {
      await remove.mutateAsync(p.id);
      onEditingChange(null);
      onPairChange("");
      setChrome(() => undefined);
    } catch (e) {
      notify(emailBuilderError(e), true);
    }
  };

  return (
    <Stack
      direction="row"
      spacing={1}
      useFlexGap
      sx={{ flexWrap: "wrap", alignItems: "center", px: 1.5, py: 1, borderBottom: 1, borderColor: "divider" }}
    >
      <Typography variant="caption" color="text.secondary">
        Header & footer
      </Typography>
      <Select
        size="small"
        value={pairId}
        displayEmpty
        disabled={!!editing || pairs.isLoading}
        onChange={(e) => apply(String(e.target.value))}
        sx={{ minWidth: 220, fontSize: 13 }}
      >
        <MenuItem value="">Template default</MenuItem>
        {mine.length > 0 && <ListSubheader>Yours</ListSubheader>}
        {mine.map((p) => (
          <MenuItem key={p.id} value={p.id}>
            {p.name}
          </MenuItem>
        ))}
        {others.length > 0 && <ListSubheader>Team</ListSubheader>}
        {others.map((p) => (
          <MenuItem key={p.id} value={p.id}>
            {p.name} · {p.created_by_email}
          </MenuItem>
        ))}
      </Select>

      {editing ? (
        <>
          <TextField size="small" value={rename} onChange={(e) => setRename(e.target.value)} label="Name" sx={{ width: 200 }} />
          <Button
            size="small"
            variant="outlined"
            onClick={() => setChrome((c) => ({ ...(c || {}), voHide: !c?.voHide }))}
          >
            {doc.chrome?.voHide ? "Show View online" : "Hide View online"}
          </Button>
          <Tooltip title="Back to the saved texts">
            <Button size="small" variant="outlined" startIcon={<RotateCcw size={14} />} onClick={() => setChrome(() => pairToChrome(editing))}>
              Revert
            </Button>
          </Tooltip>
          <Button size="small" variant="contained" disabled={busy} onClick={saveEdit}>
            Save
          </Button>
          <Button
            size="small"
            onClick={() => {
              setChrome(() => pairToChrome(editing));
              onEditingChange(null);
            }}
          >
            Cancel
          </Button>
        </>
      ) : naming !== null ? (
        <>
          <TextField
            size="small"
            autoFocus
            label="New pair name"
            value={naming}
            onChange={(e) => setNaming(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && create()}
            sx={{ width: 220 }}
          />
          <Button size="small" variant="contained" disabled={!naming.trim() || busy} onClick={create}>
            Create
          </Button>
          <Button size="small" onClick={() => setNaming(null)}>
            Cancel
          </Button>
        </>
      ) : (
        <>
          {current?.mine && (
            <Button size="small" variant="outlined" startIcon={<Pencil size={14} />} onClick={() => startEdit(current)}>
              Edit
            </Button>
          )}
          {current && (
            <Button size="small" variant="outlined" startIcon={<Copy size={14} />} disabled={busy} onClick={() => dup(current)}>
              Duplicate
            </Button>
          )}
          {current?.mine && (
            <Button size="small" color="error" startIcon={<Trash2 size={14} />} disabled={busy} onClick={() => del(current)}>
              Delete
            </Button>
          )}
          <Divider orientation="vertical" flexItem />
          <Button size="small" startIcon={<Plus size={14} />} onClick={() => setNaming("")}>
            New pair
          </Button>
          {current && !current.mine && (
            <Typography variant="caption" color="text.secondary">
              Owner: {current.created_by_email}
            </Typography>
          )}
        </>
      )}
      <Box sx={{ flex: 1 }} />
      <Button size="small" onClick={onClose} disabled={!!editing} sx={{ minWidth: 0 }} aria-label="Close">
        <X size={14} />
      </Button>
    </Stack>
  );
}
