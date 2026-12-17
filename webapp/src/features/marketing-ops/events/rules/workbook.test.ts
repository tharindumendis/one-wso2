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

// @vitest-environment node
// (jsdom's File and Blob have no arrayBuffer(); Node's do.)

// Uploading a filled template: a row repeated exactly is imported once.

import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import type { FieldDef } from "../eventsTypes";
import type { EventsConfig } from "./schema";
import { parseWorkbook } from "./workbook";

function def(field_name: string): FieldDef {
  return { field_name, header_label: field_name, data_type: "text", picklist: [], mandatory: false };
}
const config: EventsConfig = {
  statuses: [
    { name: "Booth", score: 5, enabled: true },
    { name: "Session", score: 10, enabled: true },
  ],
  fields: { Booth: [def("Email"), def("Company")], Session: [def("Email"), def("Company")] },
};

async function file(sheets: Record<string, string[][]>): Promise<File> {
  const wb = new ExcelJS.Workbook();
  for (const [name, rows] of Object.entries(sheets)) wb.addWorksheet(name).addRows(rows);
  return new File([await wb.xlsx.writeBuffer()], "list.xlsx");
}

describe("parseWorkbook — repeated rows", () => {
  it("imports an exact repeat once per tab, and counts what it left out", async () => {
    const parsed = await parseWorkbook(
      await file({
        Booth: [
          ["Email", "Company"],
          ["ana@example.com", "ACME"],
          ["ana@example.com", "ACME"],
          [" ana@example.com ", "ACME"], // the same once trimmed
          ["ana@example.com", "Acme Ltd"], // differs: kept
        ],
        // Another tab is another lead type: the same person there is kept.
        Session: [
          ["Email", "Company"],
          ["ana@example.com", "ACME"],
        ],
      }),
      config,
    );
    const booth = parsed.tabs.find((t) => t.tab === "Booth")!;
    expect(booth.rows).toEqual([
      { email: "ana@example.com", company: "ACME" },
      { email: "ana@example.com", company: "Acme Ltd" },
    ]);
    expect(booth.repeatsRemoved).toBe(2);
    expect(parsed.tabs.find((t) => t.tab === "Session")!.rows).toHaveLength(1);
    expect(parsed.totalRows).toBe(3);
  });

  it("finds a repeat when two headings for one field fill it in different rows", async () => {
    const parsed = await parseWorkbook(
      await file({
        Booth: [
          ["Email", "Company", "EMAIL"],
          ["ana@example.com", "ACME", ""],
          ["", "ACME", "ana@example.com"],
        ],
      }),
      config,
    );
    const booth = parsed.tabs.find((t) => t.tab === "Booth")!;
    expect(booth.rows).toHaveLength(1);
    expect(booth.repeatsRemoved).toBe(1);
  });
});
