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

// The work an AI workspace edits (an email, a post…) with undo and redo. Edits by hand
// and results from Claude go through the same history, so both can be undone.

import { useCallback, useEffect, useRef, useState } from "react";

export interface ChangeOptions {
  /** don't count as a new revision (the work area already shows it, e.g. typing) */
  silent?: boolean;
  /** edits with the same key within 2.5 s are one undo step */
  key?: string;
}

export interface WorkHistory<W> {
  work: W | null;
  /** the latest work, also inside callbacks made before the last render */
  current: () => W | null;
  /** counts changes the work area must redraw for */
  rev: number;
  /** counts fresh starts (another template opened): remount the work area on it */
  gen: number;
  canUndo: boolean;
  canRedo: boolean;
  /** what undo and redo would change back, when that step has a label ("Claude: Shorter letter") */
  undoLabel?: string;
  redoLabel?: string;
  /** edit a copy of the work; return false to keep it unchanged */
  change: (fn: (w: W) => void | false, opts?: ChangeOptions) => void;
  /** replace the work: fresh starts a new history, otherwise it is one undo step (with an optional label) */
  replace: (w: W, fresh: boolean, label?: string) => void;
  undo: () => void;
  redo: () => void;
  /** back to the work as it was at the last fresh start (one undo step) */
  restart: () => void;
  /**
   * The Ctrl/⌘ Z and Shift Z handler. It listens on the page's window already; a tool
   * whose work area is an iframe adds it to the iframe's document too, since key
   * presses there don't reach the page.
   */
  onKeyDown: (e: KeyboardEvent) => void;
}

const LIMIT = 100;

type Entry<W> = { w: W; label?: string };
/** edits with the same key closer together than this are one undo step */
export const MERGE_MS = 2500;

/** clone: a deep copy of the work, a stable function (e.g. imported). keys: Ctrl/⌘ Z and Shift Z (default on). */
export function useWorkHistory<W>(clone: (w: W) => W, opts: { keys?: boolean } = {}): WorkHistory<W> {
  const [work, setWork] = useState<W | null>(null);
  const ref = useRef<W | null>(null);
  const start = useRef<W | null>(null);
  // each entry is the work before (past) or after (future) one step, with that step's label
  const hist = useRef<{ past: Entry<W>[]; future: Entry<W>[]; key?: string; at: number }>({ past: [], future: [], at: 0 });
  const [rev, setRev] = useState(0);
  const [gen, setGen] = useState(0);
  const [counts, setCounts] = useState<{ past: number; future: number; undo?: string; redo?: string }>({ past: 0, future: 0 });

  const show = useCallback((w: W, redraw: boolean) => {
    ref.current = w;
    setWork(w);
    if (redraw) setRev((r) => r + 1);
    const { past, future } = hist.current;
    setCounts({ past: past.length, future: future.length, undo: past.at(-1)?.label, redo: future.at(-1)?.label });
  }, []);

  const change = useCallback<WorkHistory<W>["change"]>(
    (fn, o = {}) => {
      const prev = ref.current;
      if (prev === null) return;
      const next = clone(prev);
      if (fn(next) === false) return;
      const h = hist.current;
      const now = Date.now();
      if (!(o.key && h.key === o.key && now - h.at < MERGE_MS)) {
        h.past.push({ w: prev });
        if (h.past.length > LIMIT) h.past.shift();
      }
      h.key = o.key;
      h.at = now;
      h.future = [];
      show(next, !o.silent);
    },
    [clone, show],
  );

  const replace = useCallback<WorkHistory<W>["replace"]>(
    (w, fresh, label) => {
      if (fresh) {
        hist.current = { past: [], future: [], at: 0 };
        start.current = clone(w);
        setGen((n) => n + 1);
      } else if (ref.current !== null) {
        hist.current.past.push({ w: ref.current, label });
        if (hist.current.past.length > LIMIT) hist.current.past.shift();
        hist.current.future = [];
        hist.current.key = undefined;
      }
      show(w, true);
    },
    [clone, show],
  );

  const undo = useCallback(() => {
    const h = hist.current;
    if (!h.past.length || ref.current === null) return;
    const p = h.past.pop() as Entry<W>;
    h.future.push({ w: ref.current, label: p.label });
    h.key = undefined;
    show(p.w, true);
  }, [show]);

  const redo = useCallback(() => {
    const h = hist.current;
    if (!h.future.length || ref.current === null) return;
    const n = h.future.pop() as Entry<W>;
    h.past.push({ w: ref.current, label: n.label });
    h.key = undefined;
    show(n.w, true);
  }, [show]);

  const restart = useCallback(() => {
    if (start.current !== null) replace(clone(start.current), false);
  }, [clone, replace]);

  const current = useCallback(() => ref.current, []);

  // typing in a field keeps the field's own undo
  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      if (t?.isContentEditable || t?.closest?.("input, textarea")) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    },
    [undo, redo],
  );

  const keys = opts.keys ?? true;
  useEffect(() => {
    if (!keys) return;
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keys, onKeyDown]);

  return {
    work,
    current,
    rev,
    gen,
    canUndo: counts.past > 0,
    canRedo: counts.future > 0,
    undoLabel: counts.undo,
    redoLabel: counts.redo,
    change,
    replace,
    undo,
    redo,
    restart,
    onKeyDown,
  };
}
