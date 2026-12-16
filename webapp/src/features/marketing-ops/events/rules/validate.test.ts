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

// Email checks beyond the configured pattern, and duplicates flagged in the grid — the
// cases the DSI edge-case files showed slipping through.

import { describe, expect, it } from "vitest";
import type { FieldDef } from "../eventsTypes";
import type { Reference } from "./reference";
import type { EventsConfig } from "./schema";
import { EMAIL_RE, guessValues, tidyMulti, validateRows, type Row } from "./validate";
import { answerValue, build, changesOf, pendingValues } from "./model";

const LOOSE_EMAIL = "^[^@\\s]+@[^@\\s.]+\\.[^@\\s]+$"; // the pattern Settings holds today
function def(field_name: string, extra: Partial<FieldDef> = {}): FieldDef {
  return { field_name, header_label: field_name, data_type: "text", picklist: [], mandatory: false, ...extra };
}
const config: EventsConfig = {
  statuses: [{ name: "Booth", score: 5, enabled: true }],
  fields: {
    Booth: [
      def("Email", { mandatory: true, pattern: LOOSE_EMAIL }),
      def("Assign to User", { pattern: LOOSE_EMAIL }),
      def("Badge", { pattern: "^B-\\d+$" }),
      def("Social handle", { pattern: "^@[a-z]+$" }),
    ],
  },
};
const ref: Reference = { countries: [], states: {}, stateRequired: [], assisted: false };

const messages = (rows: Row[]) => validateRows(rows, "Booth", ref, config).map((issues) => issues.map((i) => i.message));

describe("email", () => {
  it.each([
    "amine@medina-telecom.example.",
    "mailto:amine@medina-telecom.example",
    "amine@@medina-telecom.example",
    "amine@localhost",
    "Amine <amine@medina-telecom.example>",
    "amine@medina-telecom..example",
    'amine@medina"telecom.example',
    "amine@(medina).example",
    "amine@medina-telecom.ex[ample]",
  ])("refuses %s", (email) => {
    expect(EMAIL_RE.test(email)).toBe(false);
    expect(messages([{ email }])[0]).toEqual([`“${email}” isn’t a valid email address.`]);
  });

  it.each(["ines+events@sahel-assur.example", "NOUR.SASSI@ATLASBANQUE.EXAMPLE", "a@mail.co.uk", "o'neil@x.io"])(
    "accepts %s",
    (email) => {
      expect(EMAIL_RE.test(email)).toBe(true);
      expect(messages([{ email }])[0]).toEqual([]);
    },
  );

  it("words a pattern failure by what the column holds", () => {
    expect(
      messages([{ email: "a@x.io", assign_to_user: "Riadh B.", badge: "1000", social_handle: "wso2" }])[0],
    ).toEqual([
      "“Riadh B.” isn’t a valid email address.",
      "“1000” isn’t in the format Badge needs.",
      // An "@" in the pattern doesn't make it an email column.
      "“wso2” isn’t in the format Social handle needs.",
    ]);
  });
});

describe("duplicates", () => {
  it("flags every row with the same email, the first too, ignoring case and spaces", () => {
    const out = messages([{ email: "a@example.test" }, { email: "b@example.test" }, { email: " A@EXAMPLE.TEST " }, { email: "c@example.test" }, { email: "c@example.test" }]);
    expect(out).toEqual([["Same email as row 3."], [], ["Same email as row 1."], ["Same email as row 5."], ["Same email as row 4."]]);
  });

  it("names every other row when there are more than two", () => {
    const out = messages([{ email: "a@example.test" }, { email: "a@example.test" }, { email: "a@example.test" }]);
    expect(out[1]).toEqual(["Same email as rows 1, 3."]);
  });

  it("gives a count rather than every row when the group is big", () => {
    const out = messages(Array.from({ length: 7 }, () => ({ email: "a@example.test" })));
    expect(out[0]).toEqual(["Same email as 6 other rows."]);
    expect(messages(Array.from({ length: 6 }, () => ({ email: "a@example.test" })))[0]).toEqual([
      "Same email as rows 2, 3, 4, 5, 6.",
    ]);
  });
});

describe("states", () => {
  // Any country Salesforce keeps a state list for is checked, not only the three where a
  // state is required — the lists come from Salesforce, which refuses anything else.
  const withState: EventsConfig = {
    ...config,
    fields: { Booth: [def("Email"), def("Country"), def("State")] },
  };
  const italy: Reference = { countries: ["Italy"], states: { Italy: ["Milan", "Rome"] }, stateRequired: [], assisted: false };
  const check = (state: string) =>
    validateRows([{ email: "a@x.io", country: "Italy", state }], "Booth", italy, withState)[0].map((i) => i.message);

  it("accepts a state on the list and refuses one that isn't", () => {
    expect(check("Milan")).toEqual([]);
    expect(check("Lombardy")).toEqual(["“Lombardy” isn’t one of Salesforce’s states for Italy."]);
  });
});

describe("a multi-select pick list", () => {
  const AREAS = ["APIM", "Integration", "IAM", "Healthcare", "AI"];
  const multi: EventsConfig = {
    statuses: [{ name: "Booth", score: 5, enabled: true }],
    fields: { Booth: [def("Lead Area of Interest", { data_type: "multipicklist", picklist: AREAS })] },
  };
  const issues = (value: string) =>
    validateRows([{ lead_area_of_interest: value }], "Booth", ref, multi)[0].filter(
      (i) => i.field === "lead_area_of_interest",
    );

  it.each(["APIM", "APIM;IAM", "IAM;APIM;AI"])("takes %s as it is", (value) => {
    expect(issues(value)).toEqual([]);
  });

  it("writes several values Salesforce's way: its spellings, once each, joined with ;", () => {
    const [i] = issues("apim, iam | APIM");
    expect(i.suggestion).toBe("APIM;IAM");
    expect(i.bucket).toBe("fixable");
    expect(i.message).toBe("Salesforce writes several Lead Area of Interest values as “APIM;IAM”.");
  });

  it("names the values that aren't allowed, and offers the list", () => {
    const [i] = issues("APIM;Blockchain;Quantum");
    expect(i.suggestion).toBeUndefined();
    expect(i.options).toEqual(AREAS);
    expect(i.message).toBe("“Blockchain”, “Quantum” aren’t among the allowed values for Lead Area of Interest.");
  });

  it("names the unknown value when a space or slash joins it to a known one", () => {
    expect(issues("APIM/Blockchain")[0].message).toBe(
      "“Blockchain” isn’t one of the allowed values for Lead Area of Interest.");
    expect(issues("API Management")[0].message).toBe(
      "“API Management” isn’t one of the allowed values for Lead Area of Interest.");
  });
});

describe("tidying a multi-select cell", () => {
  const AREAS = ["APIM", "Integration", "IAM"];

  it.each([
    ["APIM, IAM", "APIM;IAM"],
    ["APIM | IAM", "APIM;IAM"],
    ["APIM;;IAM;APIM", "APIM;IAM"],
    [" APIM ", "APIM"],
    ["apim, iam", "APIM;IAM"],
    ["iam", "IAM"],
    ["Apim;APIM", "APIM"],
    ["APIM IAM", "APIM;IAM"],
    ["APIM/IAM", "APIM;IAM"],
    ["APIM / IAM", "APIM;IAM"],
    ["apim / iam, Integration", "APIM;IAM;Integration"],
  ])("only the separators, spacing or capitals change: %s -> %s", (from, to) => {
    expect(tidyMulti(from, AREAS)).toBe(to);
  });

  it.each(["APIM;IAM", "APIM, Blockchain", "APIM/Blockchain", "API-M", "API Management", ""])("leaves %s as it is", (value) => {
    expect(tidyMulti(value, AREAS)).toBeUndefined();
  });

  it("applies on load with nothing to accept, and still shows as a change", () => {
    const multi: EventsConfig = {
      statuses: [{ name: "Booth", score: 5, enabled: true }],
      fields: { Booth: [def("Lead Area of Interest", { data_type: "multipicklist", picklist: AREAS })] },
    };
    const model = build(
      { Booth: [{ lead_area_of_interest: "APIM, IAM" }] },
      { name: "Example Summit", date: "2026-10-22" },
      ref,
      multi,
    );
    const [row] = model.tabs.Booth;
    expect(row.data.lead_area_of_interest).toBe("APIM;IAM");
    expect(row.issues.filter((i) => i.field === "lead_area_of_interest")).toEqual([]);
    expect(changesOf(model).map((c) => [c.from, c.to])).toEqual([["APIM, IAM", "APIM;IAM"]]);
  });

  it("keeps a list value that has a space or slash in it whole", () => {
    const list = ["Open Banking", "AI/ML", "IAM"];
    expect(tidyMulti("open banking, ai/ml", list)).toBe("Open Banking;AI/ML");
    expect(tidyMulti("Open Banking IAM", list)).toBeUndefined();
  });

  it("asks when a value matches two list entries in different capitals", () => {
    expect(tidyMulti("ai", ["AI", "Ai"])).toBeUndefined();
  });
});

describe("values not on a multi-select list", () => {
  const AREAS = ["APIM", "Integration", "IAM", "Healthcare", "Cloud", "OB", "AI"];
  const multi: EventsConfig = {
    statuses: [
      { name: "Booth", score: 5, enabled: true },
      { name: "Session", score: 10, enabled: true },
    ],
    fields: {
      Booth: [def("Lead Area of Interest", { data_type: "multipicklist", picklist: AREAS })],
      Session: [def("Lead Area of Interest", { data_type: "multipicklist", picklist: AREAS })],
    },
  };
  const F = "lead_area_of_interest";
  const model = () =>
    build(
      {
        Booth: [{ [F]: "API Management, IAM" }, { [F]: "Blockchain" }, { [F]: "api management" }],
        Session: [{ [F]: "APIM/Blockchain" }, { [F]: "Cloud" }],
      },
      { name: "Example Summit", date: "2026-10-22" },
      ref,
      multi,
    );

  it.each([
    ["API Management", ["APIM"]],
    ["Identity and Access Management", ["IAM"]],
    ["Open Banking", ["OB"]],
    ["Integrations", ["Integration"]],
    ["Health", ["Healthcare"]],
    ["Cloud Native", ["Cloud"]],
    ["AI Agents", ["AI"]],
    ["Blockchain", []],
    ["Web3", []],
  ])("guesses what %s means", (value, guess) => {
    expect(guessValues(value, AREAS)).toEqual(guess);
  });

  it("lists each distinct one once, across tabs, with its rows and guess", () => {
    expect(pendingValues(model(), F, multi)).toEqual([
      { key: "api management", value: "API Management", guess: ["APIM"], rows: 2 },
      { key: "blockchain", value: "Blockchain", guess: [], rows: 2 },
    ]);
  });

  it("replaces it on every row and tab, keeping the rest of the cell", () => {
    const next = answerValue(model(), F, "api management", ["APIM"], ref, multi);
    expect(next.tabs.Booth.map((r) => r.data[F])).toEqual(["APIM;IAM", "Blockchain", "APIM"]);
    expect(pendingValues(next, F, multi).map((p) => p.key)).toEqual(["blockchain"]);
    expect(next.tabs.Booth[0].issues.filter((i) => i.field === F)).toEqual([]);
  });

  it("takes several values, or none to remove it", () => {
    let next = answerValue(model(), F, "blockchain", ["Cloud", "AI"], ref, multi);
    expect(next.tabs.Booth[1].data[F]).toBe("Cloud;AI");
    expect(next.tabs.Session[0].data[F]).toBe("APIM;Cloud;AI");
    next = answerValue(model(), F, "blockchain", [], ref, multi);
    expect(next.tabs.Booth[1].data[F]).toBe("");
    expect(next.tabs.Session[0].data[F]).toBe("APIM");
  });
});
