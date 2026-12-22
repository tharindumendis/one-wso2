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
import { afterEach, describe, expect, it, vi } from "vitest";
import { MERGE_MS, useWorkHistory } from "./useWorkHistory";

type W = { n: number };
const clone = (w: W): W => ({ ...w });

function setup(start = 0) {
  const h = renderHook(() => useWorkHistory<W>(clone));
  act(() => h.result.current.replace({ n: start }, true));
  return h;
}

afterEach(() => vi.useRealTimers());

describe("useWorkHistory", () => {
  it("undoes and redoes edits", () => {
    const { result } = setup();
    act(() => result.current.change((w) => void (w.n = 1)));
    act(() => result.current.change((w) => void (w.n = 2)));
    expect(result.current.work).toEqual({ n: 2 });
    act(() => result.current.undo());
    expect(result.current.work).toEqual({ n: 1 });
    expect(result.current.canRedo).toBe(true);
    act(() => result.current.redo());
    expect(result.current.work).toEqual({ n: 2 });
    expect(result.current.canRedo).toBe(false);
  });

  it("keeps the work when the edit returns false", () => {
    const { result } = setup(5);
    act(() => result.current.change(() => false));
    expect(result.current.work).toEqual({ n: 5 });
    expect(result.current.canUndo).toBe(false);
  });

  it("makes quick edits with the same key one undo step", () => {
    vi.useFakeTimers();
    const { result } = setup();
    act(() => result.current.change((w) => void (w.n = 1), { key: "t" }));
    act(() => result.current.change((w) => void (w.n = 2), { key: "t" }));
    vi.advanceTimersByTime(MERGE_MS + 1);
    act(() => result.current.change((w) => void (w.n = 3), { key: "t" }));
    act(() => result.current.undo());
    expect(result.current.work).toEqual({ n: 2 });
    act(() => result.current.undo());
    expect(result.current.work).toEqual({ n: 0 });
  });

  it("counts silent edits as no new revision", () => {
    const { result } = setup();
    const rev = result.current.rev;
    act(() => result.current.change((w) => void (w.n = 1), { silent: true }));
    expect(result.current.rev).toBe(rev);
    act(() => result.current.change((w) => void (w.n = 2)));
    expect(result.current.rev).toBe(rev + 1);
  });

  it("starts a new history on a fresh replace, and one undo step otherwise", () => {
    const { result } = setup();
    act(() => result.current.change((w) => void (w.n = 1)));
    const gen = result.current.gen;
    act(() => result.current.replace({ n: 10 }, true));
    expect(result.current.gen).toBe(gen + 1);
    expect(result.current.canUndo).toBe(false);
    act(() => result.current.replace({ n: 11 }, false));
    act(() => result.current.undo());
    expect(result.current.work).toEqual({ n: 10 });
  });

  it("goes back to the work as it was opened, as an undo step", () => {
    const { result } = setup(3);
    act(() => result.current.change((w) => void (w.n = 4)));
    act(() => result.current.restart());
    expect(result.current.work).toEqual({ n: 3 });
    act(() => result.current.undo());
    expect(result.current.work).toEqual({ n: 4 });
  });

  it("undoes on Ctrl Z, but not while typing in a text box", () => {
    const { result } = setup();
    act(() => result.current.change((w) => void (w.n = 1)));
    const input = document.createElement("input");
    document.body.appendChild(input);
    act(() => void input.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })));
    expect(result.current.work).toEqual({ n: 1 });
    act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true })));
    expect(result.current.work).toEqual({ n: 0 });
    act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Z", ctrlKey: true, shiftKey: true })));
    expect(result.current.work).toEqual({ n: 1 });
    input.remove();
  });

  it("undoes on Ctrl/⌘ Z from the page or an iframe's document, but not while typing in a field", () => {
    const { result } = setup();
    act(() => result.current.change((w) => void (w.n = 1)));
    act(() => result.current.change((w) => void (w.n = 2)));
    act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true })));
    expect(result.current.work).toEqual({ n: 1 });

    // a work area in an iframe: its key presses come through onKeyDown
    const frame = document.implementation.createHTMLDocument("canvas");
    frame.addEventListener("keydown", result.current.onKeyDown);
    act(() => void frame.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", metaKey: true, shiftKey: true, bubbles: true })));
    expect(result.current.work).toEqual({ n: 2 });

    const input = frame.createElement("input");
    frame.body.append(input);
    act(() => void input.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })));
    expect(result.current.work).toEqual({ n: 2 });
    frame.removeEventListener("keydown", result.current.onKeyDown);
  });
});
