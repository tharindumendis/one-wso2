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
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Radio,
  Tooltip,
  Typography,
} from "@wso2/oxygen-ui";
import { Check, X } from "@wso2/oxygen-ui-icons-react";
import type { DuplicateGroup } from "../rules/model";
import { primaryBtn, quietBtn } from "./eventsStyles";

// Emails on more than one row of a tab, one email at a time — the same shape as the
// job-title dialog (TitleDialog).
//
// The rows are shown side by side, cell by cell, with the cells that differ marked, so
// the one to keep can be chosen by looking rather than by hunting through the grid.
// Keeping one removes the others (one undo step).

/** Goes through the emails on more than one row, one at a time, and keeps the row picked. */
export default function DuplicateDialog({
  open,
  pending,
  columnsOf,
  onKeep,
  onClose,
}: {
  /** Shown while true; closing it from outside starts the next opening afresh. */
  open: boolean;
  /** What is still unanswered, live — a settled email drops out, which is how the
   *  dialog moves on. */
  pending: DuplicateGroup[];
  /** A tab's columns, in the grid's order, with their headings. */
  columnsOf: (tab: string) => { field: string; label: string }[];
  /** Keep `rowId` and remove the group's other rows; `key` is the group's. */
  onKeep: (key: string, rowId: string) => void;
  /** The person closed the dialog. */
  onClose: () => void;
}) {
  // Skipping moves past an email without answering it; it comes round again at the end.
  const [skipped, setSkipped] = useState<string[]>([]);
  // Held with the email it was picked for, so a pick never carries over to the next one.
  const [pick, setPick] = useState<{ key: string; rowId: string } | null>(null);
  // Counted against the live list, so one undone while the dialog is open isn't counted.
  const [keptKeys, setKeptKeys] = useState<string[]>([]);
  // However it closes (the X, Done, or the workspace on a new upload), the next opening
  // starts afresh: no skip order and no count from the list before.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setSkipped([]);
      setPick(null);
      setKeptKeys([]);
    }
  }

  if (!open) return null;

  const order = [
    ...pending.filter((p) => !skipped.includes(p.key)),
    ...skipped.map((k) => pending.find((p) => p.key === k)).filter((p): p is DuplicateGroup => !!p),
  ];
  const current = order[0];
  const kept = keptKeys.filter((k) => !pending.some((p) => p.key === k)).length;
  const picked =
    pick && current && pick.key === current.key ? current.rows.find((r) => r.id === pick.rowId) : undefined;

  const keep = () => {
    if (!current || !picked) return;
    onKeep(current.key, picked.id);
    setSkipped((s) => s.filter((k) => k !== current.key));
    setPick(null);
    setKeptKeys((ks) => (ks.includes(current.key) ? ks : [...ks, current.key]));
  };
  const skip = () => {
    if (!current) return;
    setSkipped((s) => [...s.filter((k) => k !== current.key), current.key]);
    setPick(null);
  };

  // Only columns any of the rows has a value in.
  const columns = current
    ? columnsOf(current.tab).filter((c) => current.rows.some((r) => (r.data[c.field] ?? "").trim()))
    : [];
  const differs = (field: string) =>
    current ? new Set(current.rows.map((r) => (r.data[field] ?? "").trim())).size > 1 : false;

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontSize: 16, fontWeight: 800, display: "flex", alignItems: "center", gap: 1 }}>
        Same email on more than one row
        <Tooltip title="Close — anything not answered stays flagged" arrow>
          <IconButton
            size="small"
            onClick={onClose}
            aria-label="Close"
            sx={{ ml: "auto", mr: -1, color: "text.secondary", "&:hover": { color: "text.primary" } }}
          >
            <X size={18} />
          </IconButton>
        </Tooltip>
      </DialogTitle>
      <DialogContent>
        {!current ? (
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, py: 2 }}>
            <Box sx={{ color: "success.main", display: "inline-flex" }}>
              <Check size={18} />
            </Box>
            <Typography sx={{ fontSize: 14 }}>
              {kept
                ? `Done — ${kept} ${kept === 1 ? "email" : "emails"} settled. No email is on two rows.`
                : "No email is on two rows."}
            </Typography>
          </Box>
        ) : (
          <>
            <Typography sx={{ fontSize: 12, color: "text.secondary", mb: 2 }}>
              {order.length} {order.length === 1 ? "email" : "emails"} left · the rows not kept are removed
            </Typography>

            <Typography sx={LABEL_SX}>
              {current.tab} · {current.rows.length} rows
            </Typography>
            <Typography sx={{ fontSize: 15, fontWeight: 600, mb: 2, wordBreak: "break-word" }}>
              {current.email}
            </Typography>

            <Box sx={{ overflowX: "auto", border: 1, borderColor: "divider", borderRadius: 1 }}>
              <Box
                component="table"
                sx={{
                  borderCollapse: "collapse",
                  width: "100%",
                  fontSize: 13,
                  "& th, & td": {
                    px: 1.25,
                    py: 0.75,
                    borderBottom: 1,
                    borderColor: "divider",
                    textAlign: "left",
                    verticalAlign: "top",
                  },
                  "& tr:last-of-type td, & tr:last-of-type th": { borderBottom: 0 },
                }}
              >
                <thead>
                  <tr>
                    <Box component="th" sx={{ width: 160 }} />
                    {current.rows.map((r) => (
                      <Box
                        component="th"
                        key={r.id}
                        sx={{ bgcolor: picked?.id === r.id ? "action.selected" : undefined, whiteSpace: "nowrap" }}
                      >
                        <Box
                          component="label"
                          sx={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 0.5,
                            cursor: "pointer",
                            fontWeight: 700,
                          }}
                        >
                          <Radio
                            size="small"
                            checked={picked?.id === r.id}
                            onChange={() => setPick({ key: current.key, rowId: r.id })}
                            inputProps={{ "aria-label": `Keep row ${r.number}` }}
                            sx={{ p: 0.25 }}
                          />
                          Row {r.number}
                        </Box>
                      </Box>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {columns.map((c) => {
                    const diff = differs(c.field);
                    return (
                      <tr key={c.field}>
                        <Box
                          component="th"
                          sx={{ ...LABEL_SX, mb: 0, fontSize: 10, color: diff ? "warning.main" : "text.disabled" }}
                        >
                          {c.label}
                        </Box>
                        {current.rows.map((r) => (
                          <Box
                            component="td"
                            key={r.id}
                            sx={{
                              wordBreak: "break-word",
                              fontWeight: diff ? 600 : 400,
                              color: diff ? "text.primary" : "text.secondary",
                              bgcolor: picked?.id === r.id ? "action.selected" : undefined,
                            }}
                          >
                            {r.data[c.field] || "—"}
                          </Box>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </Box>
            </Box>
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, gap: 1, flexWrap: "wrap" }}>
        {!current ? (
          <Button variant="contained" sx={primaryBtn} onClick={onClose}>
            Close
          </Button>
        ) : (
          <>
            {order.length > 1 && (
              <Button sx={{ ...quietBtn, mr: "auto" }} onClick={skip}>
                Skip for now
              </Button>
            )}
            <Button variant="contained" sx={primaryBtn} disabled={!picked} onClick={keep}>
              {picked ? `Keep row ${picked.number}` : "Pick a row to keep"}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}

const LABEL_SX = {
  fontSize: 10,
  fontWeight: 700,
  letterSpacing: "0.14em",
  textTransform: "uppercase" as const,
  color: "text.disabled",
  mb: 0.6,
};
