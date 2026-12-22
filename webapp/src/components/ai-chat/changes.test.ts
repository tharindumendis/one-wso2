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

import { describe, expect, it } from "vitest";
import { applyChange, ChangeError, diffPaths, matchPath, overlaps, type Change } from "./changes";

type TestBlock = { id: string; t: string; text?: string };

const email = (): { base: string; preheader: string; sections: { id: string; kind: string; blocks: TestBlock[] }[] } => ({
  base: "generic",
  preheader: "Hi",
  sections: [
    { id: "s1", kind: "hero", blocks: [{ id: "b1", t: "title", text: "Old" }] },
    { id: "s2", kind: "text", blocks: [] },
    { id: "s3", kind: "quote", blocks: [] },
  ],
});

const ai = (...steps: Change["steps"]): Change => ({ by: "ai", label: "x", steps });

describe("applyChange", () => {
  it("sets, inserts, moves and removes by id, without touching the input", () => {
    const before = email();
    const { state, applied } = applyChange(
      before,
      ai(
        { op: "set", path: "sections/s1/blocks/b1/text", value: "New" },
        { op: "insert", path: "sections", after: "s1", value: { kind: "cta", blocks: [] } },
        { op: "move", path: "sections/s3", after: null },
        { op: "remove", path: "sections/s2" },
      ),
    );
    expect(applied).toHaveLength(4);
    expect(state.sections.map((s) => s.kind)).toEqual(["quote", "hero", "cta"]);
    expect(state.sections[1].blocks[0]).toEqual({ id: "b1", t: "title", text: "New" });
    expect(state.sections[2].id).toMatch(/^n/);
    expect(before.sections[0].blocks[0].text).toBe("Old");
  });

  it("keeps an item's id when the item is set whole, and replaces the state on an empty path", () => {
    const { state } = applyChange(email(), ai({ op: "set", path: "sections/s2", value: { id: "zz", kind: "text", blocks: [] } }));
    expect(state.sections[1].id).toBe("s2");
    const whole = applyChange(email(), ai({ op: "set", path: "", value: { base: "news", sections: [] } }));
    expect(whole.state).toEqual({ base: "news", sections: [] });
  });

  it("refuses positions, unknown ids and inserts into lists without ids, and applies nothing", () => {
    expect(() => applyChange(email(), ai({ op: "set", path: "sections/0/kind", value: "x" }))).toThrow(ChangeError);
    expect(() => applyChange(email(), ai({ op: "remove", path: "sections/s9" }))).toThrow(/Step 1: No item "s9"/);
    expect(() => applyChange({ tags: ["a"] }, ai({ op: "insert", path: "tags", value: { x: 1 } }))).toThrow(/not a list of items with ids/);
    expect(() =>
      applyChange(email(), ai({ op: "set", path: "preheader", value: "ok" }, { op: "move", path: "sections/s1", after: "s9" })),
    ).toThrow(/Step 2/);
  });

  it("skips AI steps on paths the person changed since the request, but never a person's own", () => {
    const steps: Change["steps"] = [
      { op: "set", path: "sections/s1/blocks/b1/text", value: "AI" },
      { op: "set", path: "preheader", value: "AI" },
    ];
    const r = applyChange(email(), ai(...steps), ["sections/s1"]);
    expect(r.skipped.map((s) => s.path)).toEqual(["sections/s1/blocks/b1/text"]);
    expect(r.state.preheader).toBe("AI");
    const mine = applyChange(email(), { by: "person", label: "x", steps }, ["sections/s1"]);
    expect(mine.skipped).toEqual([]);
  });

  it("skips a move after an item the person removed, and keeps the rest of the change", () => {
    const before = email();
    before.sections[0].blocks.push({ id: "b2", t: "text" });
    const live = structuredClone(before);
    live.sections[0].blocks = live.sections[0].blocks.filter((b) => b.id !== "b2");
    const r = applyChange(
      live,
      ai({ op: "set", path: "preheader", value: "AI" }, { op: "move", path: "sections/s1/blocks/b1", after: "b2" }),
      diffPaths(before, live),
    );
    expect(r.skipped.map((s) => s.op)).toEqual(["move"]);
    expect(r.state.preheader).toBe("AI");
    // an insert after the removed item is skipped the same way
    const ins = applyChange(live, ai({ op: "insert", path: "sections/s1/blocks", after: "b2", value: { id: "n1", t: "text" } }), [
      "sections/s1/blocks/b2",
    ]);
    expect(ins.skipped).toHaveLength(1);
  });

  it("still inserts into a list when the person typed in another item of it", () => {
    const steps: Change["steps"] = [
      { op: "insert", path: "sections/s1/blocks", after: "b1", value: { id: "n1", t: "text", text: "AI" } },
      { op: "move", path: "sections/s2", after: "s3" },
    ];
    // typing in b1 (the anchor) or in s3 (the anchor) doesn't stop either step
    const r = applyChange(email(), ai(...steps), ["sections/s1/blocks/b1/text", "sections/s3/kind"]);
    expect(r.skipped).toEqual([]);
    expect(r.state.sections[0].blocks.map((b) => b.id)).toEqual(["b1", "n1"]);
    expect(r.state.sections.map((s) => s.id)).toEqual(["s1", "s3", "s2"]);
    // replacing the list itself, or the section holding it, does
    expect(applyChange(email(), ai(steps[0]), ["sections/s1"]).skipped).toHaveLength(1);
    // editing inside the moved item does too
    expect(applyChange(email(), ai(steps[1]), ["sections/s2/kind"]).skipped).toHaveLength(1);
  });
});

describe("paths", () => {
  it("overlap when one is inside the other", () => {
    expect(overlaps("sections/s1", "sections/s1/blocks/b1")).toBe(true);
    expect(overlaps("sections/s1", "sections/s10")).toBe(false);
    expect(overlaps("", "anything")).toBe(true);
  });

  it("diff reports changed fields and added or removed items, not a new order", () => {
    const a = email();
    const b = email();
    b.sections[0].blocks[0].text = "Changed";
    b.sections.reverse();
    b.sections.pop(); // s1 is last after the reverse
    b.sections.push({ id: "s4", kind: "cta", blocks: [] });
    b.preheader = "Hello";
    expect(diffPaths(a, b).sort()).toEqual(["preheader", "sections/s1", "sections/s4"]);
    expect(diffPaths({ tags: ["a"] }, { tags: ["b"] })).toEqual(["tags"]);
  });

  it("match working tool patterns", () => {
    expect(matchPath("sections/**", "sections")).toBe(true);
    expect(matchPath("sections/**", "sections/s1/blocks/b1/text")).toBe(true);
    expect(matchPath("slides/*/headline", "slides/x1/headline")).toBe(true);
    expect(matchPath("slides/*/headline", "slides/x1/body")).toBe(false);
    expect(matchPath("", "")).toBe(true);
    expect(matchPath("", "base")).toBe(false);
    expect(matchPath("preheader", "preheader")).toBe(true);
  });
});
