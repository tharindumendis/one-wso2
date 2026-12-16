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

import { describe, expect, it, vi } from "vitest";
import { holdStaleChunkReload, reloadOnStaleChunk } from "./staleChunkReload";

function fakeWindow(storage: Storage | null = sessionStorage) {
  const target = new EventTarget();
  const reload = vi.fn();
  const win = {
    addEventListener: target.addEventListener.bind(target),
    get sessionStorage(): Storage {
      if (!storage) throw new Error("blocked");
      return storage;
    },
    location: { reload },
  };
  // dispatchEvent answers false when a listener cancelled the event.
  const fail = () => !target.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
  return { win, reload, fail };
}

describe("reloadOnStaleChunk", () => {
  it("reloads when a chunk fails to load", () => {
    sessionStorage.clear();
    const { win, reload, fail } = fakeWindow();
    reloadOnStaleChunk(win, () => 100_000);
    // Cancelled, so the error doesn't flash before the page goes.
    expect(fail()).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("doesn't reload again within ten seconds, so a chunk that is really missing can't loop", () => {
    sessionStorage.clear();
    let t = 100_000;
    const { win, reload, fail } = fakeWindow();
    reloadOnStaleChunk(win, () => t);
    fail();
    t += 5_000;
    // Not cancelled: the error shows.
    expect(fail()).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    t += 10_000;
    fail();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("doesn't reload when session storage is unavailable", () => {
    const { win, reload, fail } = fakeWindow(null);
    reloadOnStaleChunk(win, () => 100_000);
    expect(fail()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("doesn't reload while a page holds edits a reload would lose", () => {
    sessionStorage.clear();
    const { win, reload, fail } = fakeWindow();
    reloadOnStaleChunk(win, () => 100_000);
    const release = holdStaleChunkReload();
    expect(fail()).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    release();
    release(); // twice is once
    fail();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
