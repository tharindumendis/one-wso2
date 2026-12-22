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

// Changes to a tool's state, by a person or by Claude: a label and a list of steps,
// each naming a path and what happens there (the AI tools contract, "Change format").
// The server applies the same steps to check Claude's change (shared/ai_chat/changes.py);
// keep the two in step.
//
// Paths are field names joined by "/"; inside a list whose items carry an `id`, the
// segment is the item's id, never its position. "" is the whole state. A list without
// ids is one value: it is only ever set whole.

export type Step =
  | { op: "set"; path: string; value: unknown }
  | { op: "insert"; path: string; value: unknown; after?: string | null }
  | { op: "remove"; path: string }
  | { op: "move"; path: string; after?: string | null };

export interface Change {
  by: "person" | "ai";
  label: string;
  /** the history number the request was sent at (AI changes) */
  base?: number | null;
  steps: Step[];
}

export class ChangeError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const segs = (path: string): string[] => (path === "" ? [] : path.split("/"));
const parentOf = (path: string) => path.split("/").slice(0, -1).join("/");
const lastOf = (path: string) => path.split("/").pop() as string;

/** an item's id, when the value is an object with a string id */
const idOf = (v: unknown): string | undefined => (isObj(v) && typeof v.id === "string" ? v.id : undefined);

/** a list whose items all carry ids (an empty list counts: items added later get ids) */
export const isIdList = (v: unknown): v is Obj[] => Array.isArray(v) && v.every((x) => idOf(x) !== undefined);

function resolve(root: unknown, path: string): unknown {
  let cur = root;
  for (const s of segs(path)) {
    if (Array.isArray(cur)) {
      const item = cur.find((x) => idOf(x) === s);
      if (item === undefined) throw new ChangeError(`No item "${s}" at "${path}".`);
      cur = item;
    } else if (isObj(cur)) {
      if (!(s in cur)) throw new ChangeError(`No field "${s}" at "${path}".`);
      cur = cur[s];
    } else {
      throw new ChangeError(`"${path}" goes inside a value that has no parts.`);
    }
  }
  return cur;
}

let seq = 0;
/** a new id, unique in the list */
export function freshId(list: unknown[], prefix = "n"): string {
  for (;;) {
    const id = `${prefix}${Date.now().toString(36).slice(-4)}${(seq++).toString(36)}`;
    if (!list.some((x) => idOf(x) === id)) return id;
  }
}

function place(list: Obj[], item: Obj, after: string | null | undefined, path: string) {
  if (after === undefined) list.push(item);
  else if (after === null) list.unshift(item);
  else {
    const i = list.findIndex((x) => idOf(x) === after);
    if (i < 0) throw new ChangeError(`No item "${after}" in "${path}" to put it after.`);
    list.splice(i + 1, 0, item);
  }
}

/** apply one step to `root` in place; returns the new root (a set of "" replaces it) */
function applyStep(root: unknown, step: Step): unknown {
  const { path } = step;
  if (step.op === "set") {
    if (path === "") {
      if (!isObj(step.value)) throw new ChangeError("The whole state must be an object.");
      return step.value;
    }
    const parent = resolve(root, parentOf(path));
    const key = lastOf(path);
    if (Array.isArray(parent)) {
      const i = parent.findIndex((x) => idOf(x) === key);
      if (i < 0) throw new ChangeError(`No item "${key}" at "${path}".`);
      if (!isObj(step.value)) throw new ChangeError(`"${path}" is a list item: set it to an object.`);
      parent[i] = { ...step.value, id: key };
    } else if (isObj(parent)) {
      parent[key] = step.value;
    } else throw new ChangeError(`"${path}" goes inside a value that has no parts.`);
    return root;
  }
  if (step.op === "insert") {
    const list = resolve(root, path);
    if (!isIdList(list)) throw new ChangeError(`"${path}" is not a list of items with ids.`);
    if (!isObj(step.value)) throw new ChangeError(`An item inserted in "${path}" must be an object.`);
    const id = idOf(step.value) ?? freshId(list);
    if (list.some((x) => idOf(x) === id)) throw new ChangeError(`"${path}" already has an item "${id}".`);
    place(list, { ...step.value, id }, step.after, path);
    return root;
  }
  if (path === "") throw new ChangeError(`"${step.op}" needs a path.`);
  const parent = resolve(root, parentOf(path));
  const key = lastOf(path);
  if (step.op === "remove") {
    if (Array.isArray(parent)) {
      const i = parent.findIndex((x) => idOf(x) === key);
      if (i < 0) throw new ChangeError(`No item "${key}" at "${path}".`);
      parent.splice(i, 1);
    } else if (isObj(parent)) {
      if (!(key in parent)) throw new ChangeError(`No field "${key}" at "${path}".`);
      delete parent[key];
    } else throw new ChangeError(`"${path}" goes inside a value that has no parts.`);
    return root;
  }
  // move: within the same list
  if (!isIdList(parent)) throw new ChangeError(`"${path}" is not an item in a list with ids.`);
  const i = parent.findIndex((x) => idOf(x) === key);
  if (i < 0) throw new ChangeError(`No item "${key}" at "${path}".`);
  if (step.after === key) throw new ChangeError(`"${key}" can't go after itself.`);
  const [item] = parent.splice(i, 1);
  place(parent, item, step.after, parentOf(path));
  return root;
}

/** two paths overlap when one is the other or lies inside it */
export function overlaps(a: string, b: string): boolean {
  return a === b || a === "" || b === "" || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

const join = (a: string, b: string) => (a === "" ? b : `${a}/${b}`);
/** `path` is `ancestor` or lies inside it */
const within = (path: string, ancestor: string) =>
  ancestor === "" || path === ancestor || path.startsWith(`${ancestor}/`);

/**
 * Does an AI step meet something the person changed (one of `personPaths`)?
 * - set, remove, move: the step's own path overlaps a changed one.
 * - insert: only the list itself (or what holds it) changed. Typing in another item of
 *   the list doesn't stop Claude adding one.
 * - insert, move: the item it goes `after` was added, removed or replaced, or what holds it.
 *   Editing inside that item doesn't count.
 */
export function meetsPerson(step: Step, personPaths: string[]): boolean {
  const own =
    step.op === "insert"
      ? personPaths.some((p) => within(step.path, p))
      : personPaths.some((p) => overlaps(p, step.path));
  if (own) return true;
  if ((step.op === "insert" || step.op === "move") && typeof step.after === "string") {
    const anchor = join(step.op === "insert" ? step.path : parentOf(step.path), step.after);
    return personPaths.some((p) => within(anchor, p));
  }
  return false;
}

export interface Applied<S> {
  state: S;
  /** the steps that were applied */
  applied: Step[];
  /** AI steps left out because the person changed an overlapping path since the request */
  skipped: Step[];
}

/**
 * Apply a change to a copy of `state`. An AI change skips each step that meets one of
 * `personPaths`, the paths the person changed since the change's base (see meetsPerson).
 * Throws ChangeError when a step can't be applied; nothing is applied then.
 */
export function applyChange<S>(state: S, change: Change, personPaths: string[] = []): Applied<S> {
  let root: unknown = structuredClone(state);
  const applied: Step[] = [];
  const skipped: Step[] = [];
  change.steps.forEach((step, n) => {
    if (change.by === "ai" && meetsPerson(step, personPaths)) {
      skipped.push(step);
      return;
    }
    try {
      root = applyStep(root, step);
    } catch (e) {
      throw e instanceof ChangeError ? new ChangeError(`Step ${n + 1}: ${e.message}`) : e;
    }
    applied.push(step);
  });
  return { state: root as S, applied, skipped };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The paths where `b` differs from `a`: a changed field, an item added or removed. A
 * reordered list reports nothing (each item's own path is still the same item).
 */
export function diffPaths(a: unknown, b: unknown, path = ""): string[] {
  const at = (k: string) => (path === "" ? k : `${path}/${k}`);
  if (isIdList(a) && isIdList(b)) {
    const out: string[] = [];
    const ids = new Set([...a.map((x) => idOf(x) as string), ...b.map((x) => idOf(x) as string)]);
    ids.forEach((id) => {
      const x = a.find((i) => idOf(i) === id);
      const y = b.find((i) => idOf(i) === id);
      if (!x || !y) out.push(at(id));
      else out.push(...diffPaths(x, y, at(id)));
    });
    return out;
  }
  if (isObj(a) && isObj(b)) {
    const out: string[] = [];
    new Set([...Object.keys(a), ...Object.keys(b)]).forEach((k) => {
      if (!(k in a) || !(k in b)) out.push(at(k));
      else out.push(...diffPaths(a[k], b[k], at(k)));
    });
    return out;
  }
  return same(a, b) ? [] : [path];
}

/** does `path` match a working tool's pattern? `*` is one segment, `**` any number (also none) */
export function matchPath(pattern: string, path: string): boolean {
  const p = segs(pattern);
  const s = segs(path);
  const go = (i: number, j: number): boolean => {
    if (i === p.length) return j === s.length;
    if (p[i] === "**") return go(i + 1, j) || (j < s.length && go(i, j + 1));
    return j < s.length && (p[i] === "*" || p[i] === s[j]) && go(i + 1, j + 1);
  };
  return go(0, 0);
}
