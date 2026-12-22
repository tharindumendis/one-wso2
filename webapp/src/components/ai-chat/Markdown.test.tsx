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

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Markdown from "./Markdown";

describe("Markdown", () => {
  it("renders headings, lists, bold, italic, code and links", () => {
    const { container } = render(
      <Markdown text={"## Plan\n\n- **Bold** and *italic*\n- `code`\n\n1. First\n2. [Docs](https://example.com/a)\n\nDone."} />,
    );
    expect(screen.getByText("Plan")).toBeTruthy();
    expect(container.querySelectorAll("ul li")).toHaveLength(2);
    expect(container.querySelectorAll("ol li")).toHaveLength(2);
    expect(container.querySelector("strong")?.textContent).toBe("Bold");
    expect(container.querySelector("em")?.textContent).toBe("italic");
    expect(container.querySelector("code")?.textContent).toBe("code");
    const a = screen.getByRole("link", { name: "Docs" });
    expect(a.getAttribute("href")).toBe("https://example.com/a");
    expect(a.getAttribute("rel")).toContain("noopener");
    expect(screen.getByText("Done.")).toBeTruthy();
  });

  it("renders a table of two or more rows, and leaves a single pipe line as text", () => {
    const { container } = render(<Markdown text={"| A | B |\n|---|---|\n| 1 | 2 |"} />);
    expect(container.querySelectorAll("th")).toHaveLength(2);
    expect(container.querySelectorAll("tbody td")).toHaveLength(2);
    const one = render(<Markdown text={"| still streaming |"} />);
    expect(one.container.querySelector("table")).toBeNull();
  });

  it("never renders HTML from the text, and links only http(s)", () => {
    const { container } = render(<Markdown text={'<img src=x onerror="alert(1)"> [x](javascript:alert(1))'} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("<img src=x");
  });
});
