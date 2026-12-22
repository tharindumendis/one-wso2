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

import type { ReactNode } from "react";
import { Box, Link, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from "@wso2/oxygen-ui";

// Copied from ISAC's answer renderer (features/marketing-ops/isac/ask/Markdown.tsx),
// with headings and numbered lists added. The model writes short prose: **bold**,
// *italic*, `code`, [links](https://…), "- " bullets, "1. " steps and "## " headings.
// A markdown table is rendered too, in case one slips through.

function inline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|\*\*(.+?)\*\*|\*(.+?)\*|`(.+?)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const key = parts.length;
    if (m[1] && m[2]) {
      parts.push(
        <Link key={key} href={m[2]} target="_blank" rel="noopener noreferrer" underline="hover">
          {m[1]}
        </Link>,
      );
    } else if (m[3]) parts.push(<strong key={key}>{m[3]}</strong>);
    else if (m[4]) parts.push(<em key={key}>{m[4]}</em>);
    else if (m[5]) {
      parts.push(
        <Box key={key} component="code" sx={{ fontSize: "0.85em", px: 0.5, borderRadius: 0.5, bgcolor: "action.hover" }}>
          {m[5]}
        </Box>,
      );
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

const isTableRow = (s: string) => s.trim().startsWith("|") && s.trim().endsWith("|");
const cells = (row: string) => row.trim().slice(1, -1).split("|").map((c) => c.trim());

function MdTable({ rows }: { rows: string[] }) {
  const body = rows.slice(1).filter((r) => !/^\|[\s:|-]+\|$/.test(r.trim()));
  return (
    <TableContainer sx={{ my: 1, border: 1, borderColor: "divider" }}>
      <Table size="small">
        <TableHead>
          <TableRow>
            {cells(rows[0]).map((h, i) => (
              <TableCell key={i}>{inline(h)}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {body.map((r, ri) => (
            <TableRow key={ri}>
              {cells(r).map((c, ci) => (
                <TableCell key={ci}>{inline(c)}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}

export default function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim()) {
      i++;
      continue;
    }
    if (isTableRow(lines[i])) {
      let end = i;
      while (end < lines.length && isTableRow(lines[end])) end++;
      // A single pipe line (often a table still streaming in) stays plain text.
      if (end - i >= 2) {
        blocks.push(<MdTable key={blocks.length} rows={lines.slice(i, end)} />);
        i = end;
        continue;
      }
    }
    const heading = /^\s*#{1,4}\s+(.*)$/.exec(lines[i]);
    if (heading) {
      blocks.push(
        <Typography key={blocks.length} variant="subtitle2" sx={{ mt: 1, mb: 0.5, fontWeight: 600 }}>
          {inline(heading[1])}
        </Typography>,
      );
      i++;
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(lines[i])) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, ""));
      blocks.push(
        <Box key={blocks.length} component="ol" sx={{ my: 0.5, pl: 2.5 }}>
          {items.map((it, j) => (
            <Typography key={j} component="li" variant="body2" sx={{ mb: 0.25 }}>
              {inline(it)}
            </Typography>
          ))}
        </Box>,
      );
      continue;
    }
    if (/^\s*[-*]\s+/.test(lines[i])) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*]\s+/, ""));
      blocks.push(
        <Box key={blocks.length} component="ul" sx={{ my: 0.5, pl: 2.5 }}>
          {items.map((it, j) => (
            <Typography key={j} component="li" variant="body2" sx={{ mb: 0.25 }}>
              {inline(it)}
            </Typography>
          ))}
        </Box>,
      );
      continue;
    }
    blocks.push(
      <Typography key={blocks.length} variant="body2" sx={{ mb: 0.75, lineHeight: 1.6 }}>
        {inline(lines[i++])}
      </Typography>,
    );
  }
  return <>{blocks}</>;
}
