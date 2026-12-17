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

// The dialog that goes through emails on more than one row, one email at a time.

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import DuplicateDialog from "./DuplicateDialog";
import type { DuplicateGroup } from "../rules/model";

const ANA: DuplicateGroup = {
  key: "Booth|ana@example.com",
  tab: "Booth",
  email: "ana@example.com",
  rows: [
    { id: "r1", number: 2, data: { email: "ana@example.com", company: "ACME", job_title: "" } },
    { id: "r2", number: 5, data: { email: "ana@example.com", company: "Acme Ltd", job_title: "CTO" } },
  ],
};
const LUD: DuplicateGroup = {
  key: "Booth|lvb@example.org",
  tab: "Booth",
  email: "lvb@example.org",
  rows: [
    { id: "r3", number: 3, data: { email: "lvb@example.org" } },
    { id: "r4", number: 4, data: { email: "LVB@example.org" } },
  ],
};
const columnsOf = () => [
  { field: "email", label: "Email" },
  { field: "company", label: "Company" },
  { field: "job_title", label: "Job Title" },
  { field: "phone", label: "Phone" },
];

function renderDialog(pending: DuplicateGroup[]) {
  const props = { open: true, pending, columnsOf, onKeep: vi.fn(), onClose: vi.fn() };
  const view = render(<DuplicateDialog {...props} />);
  return { props, ...view };
}

describe("DuplicateDialog", () => {
  it("shows the rows side by side, only the columns with a value, and the cells that differ", () => {
    renderDialog([ANA]);
    expect(screen.getByText("ana@example.com", { selector: "p" })).toBeTruthy();
    expect(screen.getByText("Acme Ltd")).toBeTruthy();
    expect(screen.getByText("CTO")).toBeTruthy();
    expect(screen.queryByText("Phone")).toBeNull();
  });

  it("keeps the row picked, and nothing until one is", async () => {
    const user = userEvent.setup();
    const { props } = renderDialog([ANA, LUD]);
    expect((screen.getByRole("button", { name: "Pick a row to keep" }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("radio", { name: "Keep row 5" }));
    await user.click(screen.getByRole("button", { name: "Keep row 5" }));
    expect(props.onKeep).toHaveBeenCalledWith(ANA.key, "r2");
  });

  it("moves to the next email as each is settled, and counts them at the end", async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderDialog([ANA, LUD]);
    await user.click(screen.getByRole("radio", { name: "Keep row 2" }));
    await user.click(screen.getByRole("button", { name: "Keep row 2" }));
    rerender(<DuplicateDialog {...props} pending={[LUD]} />);
    // One left: nothing to skip to, and the last pick doesn't carry over.
    expect(screen.queryByRole("button", { name: "Skip for now" })).toBeNull();
    expect(screen.getByRole("button", { name: "Pick a row to keep" })).toBeTruthy();
    await user.click(screen.getByRole("radio", { name: "Keep row 4" }));
    await user.click(screen.getByRole("button", { name: "Keep row 4" }));
    rerender(<DuplicateDialog {...props} pending={[]} />);
    expect(screen.getByText("Done — 2 emails settled. No email is on two rows.")).toBeTruthy();
  });

  it("skips to the next and comes back to the skipped one at the end", async () => {
    const user = userEvent.setup();
    renderDialog([ANA, LUD]);
    await user.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(screen.getByText("lvb@example.org", { selector: "p" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(screen.getByText("ana@example.com", { selector: "p" })).toBeTruthy();
  });

  it("starts afresh when the workspace closes it: no skip order, no count from before", async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderDialog([ANA, LUD]);
    await user.click(screen.getByRole("radio", { name: "Keep row 2" }));
    await user.click(screen.getByRole("button", { name: "Keep row 2" }));
    rerender(<DuplicateDialog {...props} pending={[LUD]} />);
    // A new upload closes it, not the person.
    rerender(<DuplicateDialog {...props} pending={[LUD]} open={false} />);
    rerender(<DuplicateDialog {...props} pending={[LUD]} />);
    await user.click(screen.getByRole("radio", { name: "Keep row 4" }));
    await user.click(screen.getByRole("button", { name: "Keep row 4" }));
    rerender(<DuplicateDialog {...props} pending={[]} />);
    expect(screen.getByText("Done — 1 email settled. No email is on two rows.")).toBeTruthy();
  });
});
