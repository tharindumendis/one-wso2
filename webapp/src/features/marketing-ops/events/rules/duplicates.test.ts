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

// Emails on more than one row: grouped per tab, and settled by keeping one row.

import { describe, expect, it } from "vitest";
import type { FieldDef } from "../eventsTypes";
import { fromPayload, keepRow, pendingDuplicates, type Model } from "./model";
import type { Reference } from "./reference";
import type { EventsConfig } from "./schema";

function def(field_name: string): FieldDef {
  return { field_name, header_label: field_name, data_type: "text", picklist: [], mandatory: false };
}
const fields = [def("Email"), def("Company")];
const config: EventsConfig = {
  statuses: [
    { name: "Booth", score: 5, enabled: true },
    { name: "Session", score: 10, enabled: true },
  ],
  fields: { Booth: fields, Session: fields },
};
const ref: Reference = { countries: [], states: {}, stateRequired: [], assisted: false };
const event = { name: "DSI Forum", date: "2026-11-20", campaignUrl: "" };

function load(): Model {
  return fromPayload(
    {
      tabs: {
        Booth: [
          { email: "ana@acme.io", company: "ACME" },
          { email: "b@x.io", company: "B" },
          { email: " ANA@acme.io", company: "Acme Ltd" },
          { email: "ana@acme.io", company: "Acme" },
        ],
        // Another lead type: not a duplicate of Booth's.
        Session: [{ email: "ana@acme.io", company: "ACME" }],
      },
    },
    event,
    ref,
    config,
  );
}

describe("pendingDuplicates", () => {
  it("groups the rows of a tab by email, ignoring case and spaces, with their row numbers", () => {
    const groups = pendingDuplicates(load());
    expect(groups.map((g) => [g.key, g.email, g.rows.map((r) => r.number)])).toEqual([
      ["Booth|ana@acme.io", "ana@acme.io", [1, 3, 4]],
    ]);
  });
});

describe("keepRow", () => {
  it("keeps the row chosen and removes the others, and the email is no longer flagged", () => {
    const m = load();
    const [group] = pendingDuplicates(m);
    const next = keepRow(m, group.key, group.rows[1].id, ref, config);
    expect(next.tabs.Booth.map((r) => r.data.company)).toEqual(["B", "Acme Ltd"]);
    expect(next.tabs.Session).toHaveLength(1);
    expect(pendingDuplicates(next)).toEqual([]);
    expect(next.tabs.Booth.flatMap((r) => r.issues)).toEqual([]);
  });

  it("changes nothing for a row outside the group", () => {
    const m = load();
    const [group] = pendingDuplicates(m);
    expect(keepRow(m, group.key, m.tabs.Booth[1].id, ref, config)).toBe(m);
  });
});
