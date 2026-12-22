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

// Marketing Admin → AI Usage. Every Claude call a Marketing Ops tool makes: who, which
// tool and task, tokens, the estimated cost and the outcome. Filter by email (contains),
// tool and date range; totals by person, tool and day follow the same filters. No
// prompt or reply text is stored. Rows are kept for the backend's
// AI_USAGE_RETENTION_DAYS (shown under the title).

import { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Card,
  CardContent,
  Chip,
  LinearProgress,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  Typography,
} from "@wso2/oxygen-ui";
import { describeError } from "@api/errors";
import { aiToolLabel, useAiTools } from "@components/ai-chat";
import { marketingOpsServiceUrls as urls } from "@config/apiConfig";
import { MARKETING_OPS_EYEBROW } from "@constants/marketingOpsApps";
import MarketingOpsShell from "../../components/MarketingOpsShell";
import { useAiUsage, type AiUsageTotal } from "../../api/useAiUsage";

const usd = (n: number) => `$${n < 1 ? n.toFixed(4) : n.toFixed(2)}`;
const num = (n: number) => n.toLocaleString();

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <Card variant="outlined" sx={{ flex: 1, minWidth: 150 }}>
      <CardContent sx={{ py: 1.5, "&:last-child": { pb: 1.5 } }}>
        <Typography variant="caption" color="text.secondary">
          {label}
        </Typography>
        <Typography variant="h6">{value}</Typography>
      </CardContent>
    </Card>
  );
}

function Totals({ title, rows, label, onPick }: { title: string; rows: AiUsageTotal[]; label?: (k: string) => string; onPick?: (k: string) => void }) {
  return (
    <Card variant="outlined" sx={{ flex: 1, minWidth: 260 }}>
      <CardContent>
        <Typography variant="subtitle2" sx={{ mb: 1 }}>
          {title}
        </Typography>
        {rows.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            None
          </Typography>
        ) : (
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell />
                <TableCell align="right">Calls</TableCell>
                <TableCell align="right">Tokens</TableCell>
                <TableCell align="right">Cost</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.slice(0, 10).map((r) => (
                <TableRow
                  key={r.key}
                  hover={!!onPick}
                  onClick={onPick ? () => onPick(r.key) : undefined}
                  sx={{ cursor: onPick ? "pointer" : undefined }}
                >
                  <TableCell sx={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {label ? label(r.key) : r.key}
                  </TableCell>
                  <TableCell align="right">{num(r.calls)}</TableCell>
                  <TableCell align="right">{num(r.input_tokens + r.output_tokens)}</TableCell>
                  <TableCell align="right">{usd(r.cost_usd)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

export default function AiUsagePage() {
  // tool and mode names come from the server's list of AI tools; ids show for anything else
  const aiTools = useAiTools(urls.aiChat);
  const featureLabel = (f: string) => aiToolLabel(aiTools.data, f);
  const [email, setEmail] = useState("");
  const [feature, setFeature] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const [perPage, setPerPage] = useState(50);
  // the email box queries once typing pauses (300 ms), not per keystroke
  const [emailQ, setEmailQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setEmailQ(email), 300);
    return () => clearTimeout(t);
  }, [email]);
  const q = useAiUsage({ email: emailQ, feature, from, to, page: page + 1, perPage });
  const d = q.data;

  return (
    <MarketingOpsShell eyebrow={MARKETING_OPS_EYEBROW.admin} title="AI Usage" subtitle={d ? `Kept ${d.retention_days} days` : undefined}>
      <Stack spacing={2}>
        <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: "wrap" }}>
          <TextField
            size="small"
            label="Email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              setPage(0);
            }}
            sx={{ minWidth: 260 }}
          />
          <TextField
            select
            size="small"
            label="Tool"
            value={feature}
            onChange={(e) => {
              setFeature(e.target.value);
              setPage(0);
            }}
            sx={{ minWidth: 180 }}
          >
            <MenuItem value="">All tools</MenuItem>
            {(d?.features ?? []).map((f) => (
              <MenuItem key={f} value={f}>
                {featureLabel(f)}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            size="small"
            type="date"
            label="From"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              setPage(0);
            }}
            slotProps={{ inputLabel: { shrink: true } }}
          />
          <TextField
            size="small"
            type="date"
            label="To"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setPage(0);
            }}
            slotProps={{ inputLabel: { shrink: true } }}
          />
        </Stack>

        {q.isError && <Alert severity="error">{describeError(q.error)}</Alert>}
        {q.isFetching && <LinearProgress />}

        {d && (
          <>
            <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: "wrap" }}>
              <Stat label="Calls" value={num(d.totals.calls)} />
              <Stat label="Input tokens" value={num(d.totals.input_tokens)} />
              <Stat label="Output tokens" value={num(d.totals.output_tokens)} />
              <Stat label="Estimated cost" value={usd(d.totals.cost_usd)} />
            </Stack>
            <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: "wrap", alignItems: "flex-start" }}>
              <Totals
                title="By person"
                rows={d.by_user}
                onPick={(k) => {
                  setEmail(k === "(system)" ? "" : k);
                  setPage(0);
                }}
              />
              <Totals
                title="By tool"
                rows={d.by_feature}
                label={featureLabel}
                onPick={(k) => {
                  setFeature(k);
                  setPage(0);
                }}
              />
              <Totals title="By day (UTC)" rows={d.by_day} />
            </Stack>

            <Card variant="outlined">
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>When</TableCell>
                      <TableCell>Person</TableCell>
                      <TableCell>Tool</TableCell>
                      <TableCell>Task</TableCell>
                      <TableCell>Model</TableCell>
                      <TableCell align="right">In</TableCell>
                      <TableCell align="right">Cached</TableCell>
                      <TableCell align="right">Out</TableCell>
                      <TableCell align="right">Cost</TableCell>
                      <TableCell align="right">Time</TableCell>
                      <TableCell>Outcome</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {d.rows.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={11}>
                          <Typography variant="body2" color="text.secondary">
                            No AI calls match.
                          </Typography>
                        </TableCell>
                      </TableRow>
                    )}
                    {d.rows.map((r) => (
                      <TableRow key={r.id} hover>
                        <TableCell sx={{ whiteSpace: "nowrap" }}>{new Date(r.occurred_at).toLocaleString()}</TableCell>
                        <TableCell>{r.actor_email ?? "(system)"}</TableCell>
                        <TableCell>{featureLabel(r.feature)}</TableCell>
                        <TableCell>{r.task ? aiToolLabel(aiTools.data, r.feature, r.task) : ""}</TableCell>
                        <TableCell sx={{ whiteSpace: "nowrap" }}>{r.model ?? ""}</TableCell>
                        <TableCell align="right">{num(r.input_tokens + r.cache_write_tokens)}</TableCell>
                        <TableCell align="right">{num(r.cache_read_tokens)}</TableCell>
                        <TableCell align="right">{num(r.output_tokens)}</TableCell>
                        <TableCell align="right">{usd(r.cost_usd)}</TableCell>
                        <TableCell align="right">{r.duration_ms != null ? `${(r.duration_ms / 1000).toFixed(1)}s` : ""}</TableCell>
                        <TableCell>
                          <Chip
                            size="small"
                            variant="outlined"
                            label={r.outcome}
                            title={r.detail ?? undefined}
                            color={r.outcome === "success" ? "success" : r.outcome === "failure" ? "error" : "default"}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
              <Box sx={{ borderTop: 1, borderColor: "divider" }}>
                <TablePagination
                  component="div"
                  count={d.total_rows}
                  page={page}
                  rowsPerPage={perPage}
                  rowsPerPageOptions={[25, 50, 100, 200]}
                  onPageChange={(_e, p) => setPage(p)}
                  onRowsPerPageChange={(e) => {
                    setPerPage(parseInt(e.target.value, 10));
                    setPage(0);
                  }}
                />
              </Box>
            </Card>
          </>
        )}
      </Stack>
    </MarketingOpsShell>
  );
}
