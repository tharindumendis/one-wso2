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

// While a new workbook is read, the duplicate review is out of reach: the new file
// replaces the list and the undo history, so a row kept from the old list would vanish.
// It comes back once the file has been read, or has failed to be.

import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import type { FieldDef, MemberStatus, SubmissionFull } from "../eventsTypes";
import type { ParsedWorkbook } from "../rules/workbook";

const statuses: MemberStatus[] = [{ name: "Booth", score: 5, enabled: true }];
function def(field_name: string): FieldDef {
  return { field_name, header_label: field_name, data_type: "text", picklist: [], mandatory: false };
}
const fields: Record<string, FieldDef[]> = { Booth: [def("Email"), def("Company")] };
const submission: SubmissionFull = {
  id: "s1",
  event_name: "Test Event",
  event_date: "2026-12-10",
  status: "Draft",
  row_count: 2,
  payload: {
    tabs: {
      Booth: [
        { email: "ana@example.com", company: "Example" },
        { email: "ana@example.com", company: "Example Ltd" },
      ],
    },
  },
} as SubmissionFull;

const save = vi.fn(async () => ({}));
const idle = () => ({ mutateAsync: vi.fn(async () => ({})), isPending: false });
vi.mock("../../api/useEvents", () => ({
  useEventsReference: () => ({ data: { countries: [], states: {} } }),
  useMemberStatuses: () => ({ data: statuses }),
  useFieldDefs: () => ({ data: fields }),
  useSubmission: () => ({ data: submission }),
  useSubmissionComments: () => ({ data: [] }),
  useCampaignCheck: () => ({ data: undefined }),
  useSaveSubmission: () => ({ mutateAsync: save, mutate: vi.fn(), isPending: false }),
  useSuggest: () => ({ mutateAsync: vi.fn(async () => ({ answers: [] })), isPending: false }),
  useCheckTitles: () => ({ mutateAsync: vi.fn(async () => ({ answers: [] })), isPending: false }),
  useSubmitSubmission: () => idle(),
  useEscalateSubmission: () => idle(),
  useRunAutomaticReview: () => idle(),
  useUpdateSubmissionMeta: () => idle(),
  useWithdrawSubmission: () => idle(),
}));

// Only the grid's toolbar plays a part (the issue bar is in it); the grid itself measures
// a layout jsdom doesn't have.
vi.mock("./AttendeeGrid", () => ({ default: ({ toolbar }: { toolbar?: React.ReactNode }) => <>{toolbar}</> }));

/** The workbook being read: settled by the test. */
let reading: { resolve: (w: ParsedWorkbook) => void; reject: (e: Error) => void };
vi.mock("../rules/workbook", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../rules/workbook")>()),
  parseWorkbook: () =>
    new Promise<ParsedWorkbook>((resolve, reject) => {
      reading = { resolve, reject };
    }),
}));

import SubmissionWorkspace from "./SubmissionWorkspace";

afterEach(() => vi.clearAllMocks());

/** The issue bar's Review for repeated emails (the tooltip names it), not the header's. */
const REVIEW = { name: /repeated email/ };
const reviewButton = () => screen.queryByRole("button", REVIEW);
const dialogTitle = () => screen.queryByText("Same email on more than one row");

/** A one-tab workbook as read, with `repeats` rows left out as repeats. */
function parsed(rows: Record<string, string>[], repeats: number): ParsedWorkbook {
  return {
    tabs: [
      { tab: "Booth", rows, undefinedHeaders: [], missingHeaders: [], scaffoldingSkipped: 0, repeatsRemoved: repeats },
    ],
    skipped: [],
    totalRows: rows.length,
  };
}

function renderWorkspace() {
  render(
    <MemoryRouter>
      <SubmissionWorkspace id="s1" onBack={() => {}} />
    </MemoryRouter>,
  );
}

function pickFile() {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(["x"], "scan.xlsx")] } });
}

async function openReview() {
  renderWorkspace();
  fireEvent.click(await screen.findByRole("button", REVIEW));
  expect(dialogTitle()).toBeTruthy();
}

describe("duplicate review while a workbook is read", () => {
  it("closes and can't be opened until the file has been read, then comes back", async () => {
    await openReview();
    pickFile();
    await waitFor(() => expect(dialogTitle()).toBeNull());
    expect(reviewButton()).toBeNull();

    reading.resolve(
      parsed(
        [
          { email: "bo@example.com", company: "Example" },
          { email: "bo@example.com", company: "Example GmbH" },
        ],
        0,
      ),
    );
    fireEvent.click(await screen.findByRole("button", REVIEW));
    expect(await screen.findByText("bo@example.com", { selector: "p" })).toBeTruthy();
  });

  it("comes back with the list as it was when the file can't be read", async () => {
    await openReview();
    pickFile();
    await waitFor(() => expect(reviewButton()).toBeNull());

    reading.reject(new Error("The file could not be read."));
    fireEvent.click(await screen.findByRole("button", REVIEW));
    expect(screen.getByText("ana@example.com", { selector: "p" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pick a row to keep" })).toBeTruthy();
  });
});

describe("the upload summary", () => {
  it("says how many repeated rows were left out, and on which tab", async () => {
    renderWorkspace();
    await screen.findByRole("button", REVIEW);
    pickFile();
    reading.resolve(parsed([{ email: "bo@example.com", company: "Example" }], 2));
    expect(await screen.findByText("2 repeated rows")).toBeTruthy();
    expect(screen.getByText(/removed/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show details" }));
    expect(await screen.findByText("Repeated rows")).toBeTruthy();
    expect(screen.getByText(/— 2 rows/).closest("p")?.textContent).toBe("Booth — 2 rows");
  });
});
