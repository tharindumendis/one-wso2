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

import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useDraft } from "./useDraft";

describe("useDraft", () => {
  it("keeps what the person is typing when the value changes elsewhere, and saves it on blur", () => {
    const onCommit = vi.fn();
    const h = renderHook(({ value }) => useDraft(value, onCommit), { initialProps: { value: "Old" } });
    act(() => {
      h.result.current.onChange("Typed by hand");
    });
    h.rerender({ value: "From Claude" });
    expect(h.result.current.value).toBe("Typed by hand");
    act(() => h.result.current.onBlur());
    expect(onCommit).toHaveBeenCalledWith("Typed by hand");
  });

  it("follows the value while the person isn't typing in it", () => {
    const onCommit = vi.fn();
    const h = renderHook(({ value }) => useDraft(value, onCommit), { initialProps: { value: "Old" } });
    h.rerender({ value: "From Claude" });
    expect(h.result.current.value).toBe("From Claude");
    act(() => h.result.current.onBlur());
    expect(onCommit).not.toHaveBeenCalled();
  });
});
