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


// The issue bar's Job Title actions: translations go through the title dialog, any other
// suggestion on the column keeps accept-all and reject-all.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import IssueBar from "./IssueBar";
import type { FieldIssues } from "../lib/issueGroups";

/** The lists a field's issues start with, all empty. */
const NONE = { suggested: [], translations: [], states: [], aiStates: [], duplicates: [] };

const cell = (row_id: string) => ({ row_id, field: "job_title" });

function renderBar(group: Partial<FieldIssues>) {
  const props = {
    groups: [{ field: "job_title", label: "Job Title", ...NONE, blocked: 0, ...group }],
    editable: true,
    onAccept: vi.fn(),
    onReject: vi.fn(),
    onReviewTitles: vi.fn(),
  };
  render(<IssueBar {...props} />);
  return props;
}

describe("IssueBar on Job Title", () => {
  it("opens the title dialog by pointer, Enter and Space", async () => {
    const user = userEvent.setup();
    const props = renderBar({ suggested: [cell("r1")], translations: [cell("r1")] });
    const review = screen.getByRole("button", { name: /Go through each title/ });

    await user.click(review);
    review.focus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    expect(props.onReviewTitles).toHaveBeenCalledTimes(3);
    expect(screen.queryByRole("button", { name: /Accept all/ })).toBeNull();
  });

  it("keeps accept-all for suggestions that aren't translations, acting on those only", () => {
    const props = renderBar({ suggested: [cell("r1"), cell("r2")], translations: [cell("r1")] });
    expect(screen.getByRole("button", { name: /Go through each title/ })).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole("button", { name: "Accept all 1 on Job Title" }));
    expect(props.onAccept).toHaveBeenCalledWith([cell("r2")]);
  });

  it("is plain accept-all and reject-all when no suggestion is a translation", () => {
    const props = renderBar({ suggested: [cell("r1")] });
    expect(screen.queryByRole("button", { name: /Go through each title/ })).toBeNull();
    fireEvent.mouseDown(screen.getByRole("button", { name: "Reject all 1 on Job Title" }));
    expect(props.onReject).toHaveBeenCalledWith([cell("r1")]);
  });
});

describe("IssueBar on a multi-select column", () => {
  it("offers Review for values not on the list", async () => {
    const user = userEvent.setup();
    const onReviewValues = vi.fn();
    render(
      <IssueBar
        groups={[{ field: "lead_area_of_interest", label: "Area", ...NONE, blocked: 2 }]}
        editable
        onAccept={vi.fn()}
        onReject={vi.fn()}
        reviewValues={["lead_area_of_interest"]}
        onReviewValues={onReviewValues}
      />,
    );
    await user.click(screen.getByRole("button", { name: /Go through each value not on the list/ }));
    expect(onReviewValues).toHaveBeenCalledWith("lead_area_of_interest");
  });
});

describe("IssueBar on State", () => {
  const st = (row_id: string) => ({ row_id, field: "state" });
  function renderState(group: Partial<FieldIssues>) {
    const props = {
      groups: [{ field: "state", label: "State", ...NONE, blocked: 0, ...group }],
      editable: true,
      onAccept: vi.fn(),
      onReject: vi.fn(),
      onReviewStates: vi.fn(),
    };
    render(<IssueBar {...props} />);
    return props;
  }

  it("opens the state dialog, and leaves the model's guesses out of accept-all", async () => {
    const user = userEvent.setup();
    // r1: the model's guess. r2: a spelling fix from Salesforce's list. r3: no guess.
    const props = renderState({
      suggested: [st("r1"), st("r2")],
      states: [st("r1"), st("r2"), st("r3")],
      aiStates: [st("r1")],
      blocked: 1,
    });
    await user.click(screen.getByRole("button", { name: /Go through each state/ }));
    expect(props.onReviewStates).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(screen.getByRole("button", { name: "Accept all 1 on State" }));
    expect(props.onAccept).toHaveBeenCalledWith([st("r2")]);
  });

  it("has no accept-all when every suggestion is the model's", () => {
    renderState({ suggested: [st("r1")], states: [st("r1")], aiStates: [st("r1")] });
    expect(screen.getByRole("button", { name: /Go through each state/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Accept all/ })).toBeNull();
  });

  it("has no Review when no state is off the list", () => {
    renderState({ blocked: 1 });
    expect(screen.queryByRole("button", { name: /Go through each state/ })).toBeNull();
  });
});

describe("IssueBar on Email", () => {
  const em = (row_id: string) => ({ row_id, field: "email" });

  it("opens the duplicate dialog when an email is on more than one row", async () => {
    const user = userEvent.setup();
    const props = {
      groups: [{ field: "email", label: "Email", ...NONE, duplicates: [em("r1"), em("r2")], blocked: 2 }],
      editable: true,
      onAccept: vi.fn(),
      onReject: vi.fn(),
      onReviewDuplicates: vi.fn(),
    };
    render(<IssueBar {...props} />);
    await user.click(screen.getByRole("button", { name: /pick the row to keep/ }));
    expect(props.onReviewDuplicates).toHaveBeenCalledTimes(1);
  });
});

describe("IssueBar's Review hint", () => {
  const hint = () => screen.queryByRole("status");

  it("says to click Review when any field has a Review button", () => {
    renderBar({ suggested: [cell("r1")], translations: [cell("r1")] });
    expect(hint()?.textContent).toBe("Click Review to resolve");
  });

  it("isn't shown when no field has a Review button", () => {
    renderBar({ suggested: [cell("r1")] });
    expect(hint()).toBeNull();
  });

  it("isn't shown on a list that can't be edited", () => {
    render(
      <IssueBar
        groups={[
          {
            field: "job_title",
            label: "Job Title",
            ...NONE,
            suggested: [cell("r1")],
            translations: [cell("r1")],
            blocked: 0,
          },
        ]}
        editable={false}
        onAccept={vi.fn()}
        onReject={vi.fn()}
        onReviewTitles={vi.fn()}
      />,
    );
    expect(hint()).toBeNull();
  });
});
