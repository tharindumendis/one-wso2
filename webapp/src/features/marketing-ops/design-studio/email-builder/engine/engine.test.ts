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

// The compact email is the Email Builder's AI state: the AI's changes are applied to it
// and turned back into the editor's Doc. That only works if the round trip loses
// nothing, and if ids keep each section and block its own while things move.

import { describe, expect, it } from "vitest";
import { applyChange } from "@components/ai-chat/changes";
import { clone, ensureIds, fromCompact, fromTemplate, isContainer, render, toCompact, type Block, type Doc, type Lib } from "./engine";
import library from "./__fixtures__/library.json";

// the active library version served by the backend (GET /api/design-studio/email-builder/library)
const lib = library as unknown as Lib;
const templates = Object.keys(lib.templates);

function ids(doc: Doc): string[] {
  const out: string[] = [];
  const walk = (bs: Block[]) =>
    bs.forEach((b) => {
      out.push(b.id ?? "");
      if (isContainer(b)) walk(b.blocks);
    });
  doc.sections.forEach((s) => {
    out.push(s.id ?? "");
    walk(s.blocks);
  });
  return out;
}

describe("compact round trip", () => {
  it("has templates to check", () => {
    expect(templates.length).toBeGreaterThan(5);
  });

  it.each(templates)("%s comes back unchanged, with its ids", (t) => {
    const doc = fromTemplate(t, lib);
    const c = toCompact(doc);
    const again = fromCompact(clone(c), lib, doc);
    expect(render(again, lib)).toBe(render(doc, lib));
    expect(toCompact(again)).toEqual(c);
    // without the editor's doc (a saved team template): the same email
    expect(render(fromCompact(clone(c), lib), lib)).toBe(render(doc, lib));
  });
});

describe("ids", () => {
  it("are given once, are unique, and survive a copy", () => {
    const doc = fromTemplate(templates[0], lib);
    toCompact(doc);
    const first = ids(doc);
    expect(first.every(Boolean)).toBe(true);
    expect(new Set(first).size).toBe(first.length);
    toCompact(doc);
    expect(ids(doc)).toEqual(first);
    expect(ids(clone(doc))).toEqual(first);
  });

  it("give a duplicated section a new id and leave the original's alone", () => {
    const doc = fromTemplate(templates[0], lib);
    ensureIds(doc);
    const original = doc.sections[0].id;
    doc.sections.splice(1, 0, clone(doc.sections[0]));
    ensureIds(doc);
    expect(doc.sections[0].id).toBe(original);
    expect(doc.sections[1].id).not.toBe(original);
  });
});

describe("an AI change on the compact email", () => {
  it("changes only the block it names, even after the person moved sections", () => {
    const doc = fromTemplate("generic", lib);
    const sent = toCompact(doc);
    const target = sent.sections.flatMap((s) => s.blocks.map((b) => ({ s, b }))).find(({ b }) => typeof b.text === "string");
    expect(target).toBeTruthy();
    const { s, b } = target!;

    // the person moves the target's section to the end before the reply arrives
    const live = clone(doc);
    const i = live.sections.findIndex((x) => x.id === s.id);
    live.sections.push(...live.sections.splice(i, 1));

    const { state } = applyChange(toCompact(live), {
      by: "ai",
      label: "New text",
      steps: [{ op: "set", path: `sections/${s.id}/blocks/${b.id}/text`, value: "Changed by Claude" }],
    });
    const next = fromCompact(state, lib, live);
    expect(next.sections.map((x) => x.id)).toEqual(live.sections.map((x) => x.id));
    const html = render(next, lib);
    expect(html).toContain("Changed by Claude");
    // everything else is as the person left it
    const back = fromCompact(applyChange(toCompact(next), { by: "ai", label: "", steps: [{ op: "set", path: `sections/${s.id}/blocks/${b.id}/text`, value: b.text }] }).state, lib, next);
    expect(render(back, lib)).toBe(render(live, lib));
  });
});
