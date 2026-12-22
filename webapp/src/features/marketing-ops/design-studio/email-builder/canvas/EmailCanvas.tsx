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

/* eslint-disable @typescript-eslint/no-explicit-any, react-hooks/immutability, react-hooks/refs -- ported from the standalone email tool; kept close to the source (zero-width characters in the regexes are intended) */

// Ported from the standalone Choreo email tool (Choreo-email-builder @ cdf7d56): its
// class names are kept and backed by ./emailCanvas.css, scoped to .eb-canvas.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Bold, Copy, ExternalLink, GripVertical, Link as LinkIcon, Plus, Settings2, Trash2, Unlink, X } from "@wso2/oxygen-ui-icons-react";
import "./emailCanvas.css";
import {
  ADDABLE,
  ADDABLE_SECTIONS,
  BOLD,
  KINDS,
  KIND_HINTS,
  LINK,
  SECTION_LABELS,
  clone,
  decodeEntities,
  encodeText,
  getContainer,
  isContainer,
  isList,
  newBlock,
  newSection,
  render,
  setField,
  type Block,
  type Container,
  type Doc,
  type FieldSpec,
  type Leaf,
  SIZABLE,
  baseImgWidth,
  maxImgWidth,
  type Lib,
  type List,
  type ListItem,
} from "../engine/engine";
import { useDraft } from "../useDraft";

/**
 * Visual editor for an email (Elementor-style), all in code — no AI:
 *  - click any text to type in place; select words for Bold / Link
 *  - click a button, image or link to set its URL (and image / alt text)
 *  - hover a block for its toolbar: drag to move, up / down, duplicate, delete
 *  - "+" under a block adds a component there; the left rail adds / moves sections
 * The canvas shows the real template HTML plus a few data-* markers; the
 * exported HTML is rendered without them.
 */

export type Change = (fn: (d: Doc) => void | false, opts?: { silent?: boolean; key?: string }) => void;

interface Props {
  doc: Doc;
  lib: Lib;
  rev: number;
  width: "desktop" | "mobile";
  mode: "edit" | "preview";
  onChange: Change;
  /** the locked parts ("View online", footer texts) are unlocked with the code */
  unlocked?: boolean;
  /** a click on a locked part */
  onLocked?: () => void;
  /** key presses inside the canvas, which don't reach the page (the history's undo keys) */
  onKey?: (e: KeyboardEvent) => void;
}

type Menu =
  | { t: "insert"; cid: string; index: number; x: number; y: number }
  | { t: "section"; index: number; x: number; y: number }
  | { t: "settings"; bid: string; item?: number; only?: string; x: number; y: number }
  | { t: "link"; x: number; y: number; href: string; create: boolean }
  | null;

const parse = (id: string) => id.split(".").map(Number);
const parentId = (id: string) => id.split(".").slice(0, -1).join(".");
function locate(d: Doc, bid: string) {
  const p = parse(bid);
  const c = getContainer(d, p.slice(0, -1));
  const i = p[p.length - 1];
  return { c, i, b: c?.blocks?.[i] as Block };
}
const label = (k: string) => (k === "tile" ? "Card" : KINDS[k]?.label || SECTION_LABELS[k] || k);
const escAttr = (u: string) => u.trim().replace(/&(?!amp;)/g, "&amp;").replace(/"/g, "&quot;");

/** Edited DOM → the design system's inline HTML (links, bold, line breaks). */
function domToHtml(el: HTMLElement, ctx: "default" | "plain" | "title", inAnchor: boolean): string {
  const walk = (n: Node): string => {
    if (n.nodeType === 3) return encodeText(n.textContent || "");
    if (n.nodeType !== 1) return "";
    const e = n as HTMLElement;
    const inner = () => Array.from(e.childNodes).map(walk).join("");
    const tag = e.tagName;
    if (tag === "BR") return "<br>";
    if (tag === "A") return inAnchor ? inner() : LINK[ctx](escAttr(e.getAttribute("href") || ""), inner());
    if (tag === "B" || tag === "STRONG" || (tag === "SPAN" && /font-weight:\s*(600|700|bold)/.test(e.getAttribute("style") || ""))) {
      const t = inner();
      return t ? BOLD(t) : "";
    }
    if (tag === "DIV" || tag === "P") return (e.previousSibling ? "<br>" : "") + inner();
    return inner();
  };
  return Array.from(el.childNodes).map(walk).join("").replace(/(<br>)+$/, "");
}

export function EmailCanvas({ doc, lib, rev, width, mode, onChange, unlocked = false, onLocked, onKey: onPageKey }: Props) {
  const unlockedRef = useRef(unlocked);
  unlockedRef.current = unlocked;
  const onLockedRef = useRef(onLocked);
  onLockedRef.current = onLocked;
  const frame = useRef<HTMLIFrameElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const [hover, setHover] = useState<{ b?: string; s?: string; it?: string }>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu>(null);
  const [selBar, setSelBar] = useState<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState<{ bid: string; k: string; x: number; y: number; target?: { cid: string; index: number; x: number; y: number; w: number } } | null>(null);
  const [tick, setTick] = useState(0);
  const [force, setForce] = useState(0);
  const linkEl = useRef<HTMLAnchorElement | null>(null);
  const savedRange = useRef<Range | null>(null);
  const editMode = mode === "edit";

  const fd = () => frame.current?.contentDocument || null;
  const pageKey = useRef(onPageKey);
  pageKey.current = onPageKey;
  const q = (sel: string) => fd()?.querySelector<HTMLElement>(sel) || null;
  const blockEl = (bid: string) => q(`[data-eb="${bid}"]`);
  const sectionEl = (s: string) => q(`[data-es="${s}"]`);

  /** Rect of an iframe element in wrapper coordinates. */
  const rectOf = (el: Element | null) => {
    const f = frame.current;
    if (!el || !f) return null;
    const r = el.getBoundingClientRect();
    return { x: f.offsetLeft + r.left, y: f.offsetTop + r.top, w: r.width, h: r.height };
  };

  /* ---------- fit the iframe to its content ---------- */
  const fit = useCallback(() => {
    const d = fd();
    const f = frame.current;
    if (!d || !f || !d.body) return;
    let bottom = 0;
    Array.from(d.body.children).forEach((c) => {
      const r = c.getBoundingClientRect();
      if (r.height) bottom = Math.max(bottom, r.bottom);
    });
    const h = Math.max(400, Math.ceil(bottom + (d.defaultView?.scrollY || 0) + 24));
    if (Math.abs(f.offsetHeight - h) > 2) f.style.height = `${h}px`;
    setTick((t) => t + 1);
  }, []);

  /* ---------- locked parts: "View online" label and footer texts (only after unlocking) ---------- */
  const commitChrome = useCallback(
    (el: HTMLElement, removeIfEmpty: boolean) => {
      if (!unlockedRef.current) return;
      const key = el.dataset.cf || "";
      if (!key || key === "vo-hidden") return;
      const empty = !(el.textContent || "").replace(/\u00a0/g, " ").trim();
      const c = el.cloneNode(true) as HTMLElement;
      c.querySelectorAll("[contenteditable],[data-cf],[spellcheck]").forEach((x) => ["contenteditable", "data-cf", "spellcheck"].forEach((a) => x.removeAttribute(a)));
      const html = empty ? "" : c.innerHTML.replace(/(<br>)+$/, "").replace(/<div>/g, "<br>").replace(/<\/div>/g, "");
      onChange(
        (d) => {
          d.chrome = { ...(d.chrome || {}) };
          if (key === "vo") {
            if (empty) d.chrome.voHide = true;
            else d.chrome.voLabel = (el.textContent || "").trim();
          } else d.chrome.foot = { ...(d.chrome.foot || {}), [key]: html };
        },
        removeIfEmpty ? { key: `cf:${key}` } : { silent: true, key: `cf:${key}` },
      );
      fit();
    },
    [onChange, fit],
  );

  /* ---------- text commits (silent: the canvas already shows the text) ---------- */
  const commitField = useCallback(
    (el: HTMLElement) => {
      const [owner, slotS] = (el.dataset.ef || "").split("|");
      const slot = +slotS;
      const [bid, itemS] = owner.split(":");
      if (slotS && slotS.startsWith("f:")) {
        // a form block: its texts live in the form JSON (v[0]) — question, scale captions, option labels, intro
        const [k, i, j] = slotS.slice(2).split(".");
        const t = (el.textContent || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
        onChange(
          (d) => {
            const { b } = locate(d, bid);
            if (!b || isContainer(b) || b.k !== "form") return false;
            const leaf = b as Leaf;
            let spec: any;
            try {
              spec = JSON.parse(leaf.v[0]);
            } catch {
              return false;
            }
            const Q = spec.questions?.[+i];
            if (k === "intro") spec.intro = t;
            else if (!Q) return false;
            else if (k === "q") Q.q = t;
            else if (k === "low") Q.low = t;
            else if (k === "high") Q.high = t;
            else if (k === "o" && Q.options?.[+j]) Q.options[+j].label = t;
            else return false;
            const nv = JSON.stringify(spec);
            if (nv === leaf.v[0]) return false;
            leaf.v[0] = nv;
          },
          { silent: true, key: el.dataset.ef },
        );
        fit();
        return;
      }
      const inAnchor = !!el.closest("a") || !!el.querySelector(".btn-dark-txt");
      onChange(
        (d) => {
          const { b, c } = locate(d, bid);
          if (!b || isContainer(b)) return false;
          const spec = KINDS[b.k];
          const target: Leaf | ListItem | undefined = itemS !== undefined ? (b as List).items[+itemS] : (b as Leaf);
          const f = (itemS !== undefined ? spec?.item : spec?.fields)?.find((x) => x.slot === slot);
          if (!target || !f) return false;
          const ctx = f.kind === "title" ? "title" : c.k === "plain-letter" ? "plain" : "default";
          const html = domToHtml(el, ctx, inAnchor && f.kind !== "title");
          if (decodeEntities(html) === decodeEntities(target.v[slot] ?? "")) return false;
          setField(target, f, html);
        },
        { silent: true, key: el.dataset.ef },
      );
      fit();
    },
    [onChange, fit],
  );

  /* ---------- write the email into the canvas ---------- */
  useLayoutEffect(() => {
    const f = frame.current;
    const d = f?.contentDocument;
    if (!d) return;
    const html = render(docRef.current, lib, { edit: editMode, unlocked });
    d.open();
    d.write(html);
    d.close();
    linkEl.current = null;
    setSelBar(null);
    fit();
    const timers = [80, 300, 900].map((ms) => setTimeout(fit, ms));
    d.addEventListener("load", fit, true); // images
    return () => timers.forEach(clearTimeout);
  }, [rev, editMode, lib, fit, force, unlocked]);

  useEffect(() => {
    const t = setTimeout(fit, 260);
    window.addEventListener("resize", fit);
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", fit);
    };
  }, [width, fit]);

  /* ---------- events inside the canvas ---------- */
  useEffect(() => {
    const d = fd();
    if (!d) return;
    const onMove = (e: MouseEvent) => {
      const t = e.target as Element;
      if (!t?.closest) return;
      const b = t.closest("[data-eb]")?.getAttribute("data-eb") || undefined;
      const s = t.closest("[data-es]")?.getAttribute("data-es") || undefined;
      const it = t.closest("[data-ei]")?.getAttribute("data-ei") || undefined;
      // sticky: moving into empty space (or toward a toolbar outside the block) keeps the last one
      setHover((h) => {
        const n = { b: b ?? h.b, s: s ?? h.s, it: it ?? ((b ?? h.b) === h.b ? h.it : undefined) };
        return n.b === h.b && n.s === h.s && n.it === h.it ? h : n;
      });
    };
    const onClick = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      const a = t.closest("a");
      if (a) e.preventDefault();
      if (!editMode) {
        if (a?.href && /^https?:/.test(a.href)) window.open(a.href, "_blank", "noopener");
        return;
      }
      setMenu(null);
      // "View online" and the footer are locked until the code is entered
      const cf = t.closest<HTMLElement>("[data-cf]");
      if (cf) {
        setSelected(null);
        if (!unlockedRef.current) onLockedRef.current?.();
        return;
      }
      if (!unlockedRef.current && (t.closest(".dm-viewonline") || t.closest(".foot-nav, .original-only"))) {
        onLockedRef.current?.();
        return;
      }
      const ef = t.closest<HTMLElement>("[data-ef]");
      const bid = t.closest("[data-eb]")?.getAttribute("data-eb") || null;
      const it = t.closest("[data-ei]")?.getAttribute("data-ei");
      setSelected(bid);
      const r = rectOf(t);
      // inline link inside a text field → link popover
      if (a && ef && ef.contains(a)) {
        linkEl.current = a;
        if (r) setMenu({ t: "link", x: r.x, y: r.y + r.h + 6, href: a.getAttribute("href") || "", create: false });
        return;
      }
      // button / image / linked name → settings for that block (only the field that matches)
      if (bid && (a || t.tagName === "IMG")) {
        const img = t.tagName === "IMG" ? t : null;
        const only = img ? img.getAttribute("src") || "" : a?.getAttribute("href") || "";
        const item = it ? +it.split(":")[1] : undefined;
        if (r) setMenu({ t: "settings", bid, item, only, x: r.x, y: r.y + r.h + 6 });
        return;
      }
      if (!ef && bid && !ef) {
        const b = locate(docRef.current, bid).b;
        if (b && (b.k === "spacer" || b.k === "image" || b.k === "badge" || b.k === "banner")) {
          const br = rectOf(blockEl(bid));
          if (br) setMenu({ t: "settings", bid, x: br.x + 8, y: br.y + br.h + 6 });
        }
      }
    };
    const onInput = (e: Event) => {
      const cf = (e.target as HTMLElement)?.closest?.<HTMLElement>("[data-cf]");
      if (cf) return commitChrome(cf, false);
      const ef = (e.target as HTMLElement)?.closest?.<HTMLElement>("[data-ef]");
      if (ef) commitField(ef);
    };
    const onOut = (e: Event) => {
      const cf = (e.target as HTMLElement)?.closest?.<HTMLElement>("[data-cf]");
      if (cf && !(cf.textContent || "").trim()) commitChrome(cf, true); // emptied → removed (with its separator)
    };
    const onKey = (e: KeyboardEvent) => {
      const cf = (e.target as HTMLElement)?.closest?.<HTMLElement>("[data-cf]");
      if (cf && (e.key === "Enter" || e.key === "Escape")) {
        e.preventDefault();
        cf.blur();
        return;
      }
      const ef = (e.target as HTMLElement)?.closest?.<HTMLElement>("[data-ef]");
      if (!ef) return;
      if (e.key === "Enter") {
        e.preventDefault();
        if (ef.dataset.long === "1") d.execCommand("insertLineBreak");
      } else if (e.key === "Escape") {
        ef.blur();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        d.execCommand("bold");
        commitField(ef);
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openLinkCreate();
      }
    };
    const onPaste = (e: ClipboardEvent) => {
      const ef = (e.target as HTMLElement)?.closest?.<HTMLElement>("[data-ef]");
      if (!ef) return;
      e.preventDefault();
      const text = (e.clipboardData?.getData("text/plain") || "").replace(/\r/g, "");
      if (ef.dataset.long !== "1") d.execCommand("insertText", false, text.replace(/\s*\n\s*/g, " "));
      else
        text.split("\n").forEach((line, i) => {
          if (i) d.execCommand("insertLineBreak");
          if (line) d.execCommand("insertText", false, line);
        });
      commitField(ef);
    };
    const onSel = () => {
      const s = d.getSelection();
      if (!s || s.isCollapsed || !s.rangeCount) return setSelBar(null);
      const range = s.getRangeAt(0);
      const host = (range.commonAncestorContainer.nodeType === 1 ? (range.commonAncestorContainer as Element) : range.commonAncestorContainer.parentElement)?.closest<HTMLElement>("[data-ef]");
      if (!host || host.closest("a") || host.dataset.kind === "title") return setSelBar(null);
      savedRange.current = range.cloneRange();
      const r = range.getBoundingClientRect();
      const f = frame.current!;
      setSelBar({ x: f.offsetLeft + r.left + r.width / 2, y: f.offsetTop + r.top - 8 });
    };
    d.addEventListener("mousemove", onMove);
    d.addEventListener("click", onClick, true);
    d.addEventListener("input", onInput);
    d.addEventListener("focusout", onOut);
    d.addEventListener("keydown", onKey);
    const toPage = (e: KeyboardEvent) => pageKey.current?.(e);
    d.addEventListener("keydown", toPage);
    d.addEventListener("paste", onPaste);
    d.addEventListener("selectionchange", onSel);
    return () => {
      d.removeEventListener("mousemove", onMove);
      d.removeEventListener("click", onClick, true);
      d.removeEventListener("input", onInput);
      d.removeEventListener("focusout", onOut);
      d.removeEventListener("keydown", onKey);
      d.removeEventListener("keydown", toPage);
      d.removeEventListener("paste", onPaste);
      d.removeEventListener("selectionchange", onSel);
    };
    // re-attach after every write (document.open() drops listeners)
  }, [rev, editMode, commitField, commitChrome, force, unlocked]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- keyboard on a selected block (not while typing) ---------- */
  useEffect(() => {
    const d = fd();
    const onKey = (e: KeyboardEvent) => {
      if (!selected || !editMode) return;
      const tgt = e.target as HTMLElement;
      if (tgt?.closest?.("[data-ef], input, textarea, select")) return;
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        removeBlock(selected);
      }
    };
    window.addEventListener("keydown", onKey);
    d?.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      d?.removeEventListener("keydown", onKey);
    };
  });  

  /* ---------- structure operations ---------- */
  const removeBlock = (bid: string) => {
    onChange((d) => void locate(d, bid).c.blocks.splice(locate(d, bid).i, 1));
    setSelected(null);
    setMenu(null);
  };
  const moveBlock = (bid: string, dir: -1 | 1) =>
    onChange((d) => {
      const { c, i } = locate(d, bid);
      const j = i + dir;
      if (j < 0 || j >= c.blocks.length) return false;
      [c.blocks[i], c.blocks[j]] = [c.blocks[j], c.blocks[i]];
      setSelected(`${parentId(bid)}.${j}`);
    });
  const dupBlock = (bid: string) =>
    onChange((d) => {
      const { c, i, b } = locate(d, bid);
      c.blocks.splice(i + 1, 0, clone(b));
      setSelected(`${parentId(bid)}.${i + 1}`);
    });
  const insertBlock = (cid: string, index: number, k: string) => {
    const d0 = docRef.current;
    const c0 = getContainer(d0, parse(cid));
    const nb = newBlock(k, c0.k, d0.base, lib);
    if (!nb) return;
    onChange((d) => void getContainer(d, parse(cid)).blocks.splice(index, 0, nb as Block));
    setSelected(`${cid}.${index}`);
    setMenu(null);
    // focus the new block's first text so the person can type right away
    setTimeout(() => {
      const el = q(`[data-eb="${cid}.${index}"] [data-ef]`);
      if (el) {
        el.focus();
        const s = fd()?.getSelection();
        s?.selectAllChildren(el);
      }
    }, 60);
  };
  const itemOp = (iid: string, op: "up" | "down" | "dup" | "del") =>
    onChange((d) => {
      const [bid, js] = iid.split(":");
      const l = locate(d, bid).b as List;
      const j = +js;
      if (op === "dup") l.items.splice(j + 1, 0, clone(l.items[j]));
      else if (op === "del") {
        if (l.items.length === 1) return false;
        l.items.splice(j, 1);
      } else {
        const k = op === "up" ? j - 1 : j + 1;
        if (k < 0 || k >= l.items.length) return false;
        [l.items[j], l.items[k]] = [l.items[k], l.items[j]];
      }
    });
  const sectionOp = (s: number, op: "up" | "down" | "dup" | "del") =>
    onChange((d) => {
      const n = d.sections.length;
      if (op === "dup") d.sections.splice(s + 1, 0, clone(d.sections[s]));
      else if (op === "del") {
        if (n === 1) return false;
        d.sections.splice(s, 1);
      } else {
        const k = op === "up" ? s - 1 : s + 1;
        if (k < 0 || k >= n) return false;
        [d.sections[s], d.sections[k]] = [d.sections[k], d.sections[s]];
      }
      setHover({});
    });
  const addSection = (index: number, k: string) => {
    const sec = newSection(k, docRef.current.base, lib);
    if (!sec) return;
    onChange((d) => void d.sections.splice(index, 0, sec));
    setMenu(null);
  };

  /* ---------- drag & drop (blocks) ---------- */
  const dropTargets = (k: string, from: string) => {
    const out: { cid: string; index: number; x: number; y: number; w: number; area: { y1: number; y2: number; x1: number; x2: number } }[] = [];
    const visit = (c: Container, cid: string) => {
      const allowed = (ADDABLE[c.k] || []).includes(k) || cid === parentId(from);
      const el = cid.includes(".") ? blockEl(cid) : sectionEl(cid);
      const cr = rectOf(el);
      if (allowed && cr) {
        const area = { y1: cr.y, y2: cr.y + cr.h, x1: cr.x, x2: cr.x + cr.w };
        const rs = c.blocks.map((_, i) => rectOf(blockEl(`${cid}.${i}`)));
        for (let i = 0; i <= c.blocks.length; i++) {
          const r = rs[i] || null;
          const prev = rs[i - 1] || null;
          const y = r && prev ? (prev.y + prev.h + r.y) / 2 : r ? r.y - 2 : prev ? prev.y + prev.h + 2 : cr.y + 24;
          const ref = r || prev || { x: cr.x + 24, w: cr.w - 48 };
          out.push({ cid, index: i, x: ref.x, y, w: ref.w, area });
        }
      }
      c.blocks.forEach((b, i) => {
        if (isContainer(b) && `${cid}.${i}` !== from) visit(b, `${cid}.${i}`);
      });
    };
    docRef.current.sections.forEach((s, i) => visit(s, String(i)));
    return out;
  };
  const startDrag = (e: React.PointerEvent, bid: string) => {
    e.preventDefault();
    const b = locate(docRef.current, bid).b;
    if (!b) return;
    const targets = dropTargets(b.k, bid);
    blockEl(bid)?.classList.add("eb-dragging");
    setMenu(null);
    let cur: (typeof targets)[number] | undefined;
    const move = (ev: PointerEvent) => {
      const wr = wrap.current!.getBoundingClientRect(); // the wrapper's parent scrolls; re-read each move
      const x = ev.clientX - wr.left;
      const y = ev.clientY - wr.top;
      const yy = y;
      const inside = targets.filter((t) => yy >= t.area.y1 - 30 && yy <= t.area.y2 + 30 && x >= t.area.x1 - 60 && x <= t.area.x2 + 60);
      const pool = inside.length ? inside : targets;
      // innermost container wins when nested (smaller area)
      cur = pool.reduce<(typeof targets)[number] | undefined>((best, t) => {
        if (!best) return t;
        const dt = Math.abs(t.y - yy) + (t.area.y2 - t.area.y1) / 4000;
        const db = Math.abs(best.y - yy) + (best.area.y2 - best.area.y1) / 4000;
        return dt < db ? t : best;
      }, undefined);
      setDrag({ bid, k: b.k, x, y, target: cur && { cid: cur.cid, index: cur.index, x: cur.x, y: cur.y, w: cur.w } });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      blockEl(bid)?.classList.remove("eb-dragging");
      setDrag(null);
      if (!cur) return;
      const { cid, index } = cur;
      onChange((d) => {
        const src = locate(d, bid);
        const dst = getContainer(d, parse(cid));
        let at = index;
        if (dst === src.c && index > src.i) at -= 1;
        if (dst === src.c && at === src.i) return false;
        const [blk] = src.c.blocks.splice(src.i, 1);
        dst.blocks.splice(at, 0, blk);
      });
      setSelected(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    setDrag({ bid, k: b.k, x: 0, y: 0 });
  };

  /* ---------- links in text ---------- */
  const openLinkCreate = () => {
    const r = savedRange.current;
    const f = frame.current;
    if (!r || !f) return;
    const rr = r.getBoundingClientRect();
    setSelBar(null);
    setMenu({ t: "link", x: f.offsetLeft + rr.left, y: f.offsetTop + rr.bottom + 6, href: "https://", create: true });
  };
  const applyLink = (href: string, create: boolean) => {
    const d = fd();
    if (!d) return;
    const url = href.trim();
    if (create) {
      const r = savedRange.current;
      if (!r || !url) return setMenu(null);
      const host = (r.commonAncestorContainer.nodeType === 1 ? (r.commonAncestorContainer as Element) : r.commonAncestorContainer.parentElement)?.closest<HTMLElement>("[data-ef]");
      if (!host) return setMenu(null);
      const owner = (host.dataset.ef || "").split("|")[0].split(":")[0];
      const plain = locate(docRef.current, owner).c?.k === "plain-letter";
      const tmp = d.createElement("div");
      tmp.innerHTML = LINK[plain ? "plain" : "default"](escAttr(url), "");
      const a = tmp.firstChild as HTMLAnchorElement;
      a.appendChild(r.extractContents());
      r.insertNode(a);
      commitField(host);
    } else if (linkEl.current) {
      const a = linkEl.current;
      const host = a.closest<HTMLElement>("[data-ef]");
      if (url) a.setAttribute("href", url);
      else a.replaceWith(...Array.from(a.childNodes));
      if (host) commitField(host);
    }
    setMenu(null);
  };

  /* ---------- overlay geometry ---------- */
  void tick;
  const showBlock = editMode && !drag ? hover.b || selected : null;
  const bRect = showBlock ? rectOf(blockEl(showBlock)) : null;
  const selRect = editMode && selected && selected !== showBlock ? rectOf(blockEl(selected)) : null;
  const sRect = editMode && !drag && hover.s !== undefined ? rectOf(sectionEl(hover.s)) : null;
  const iRect = editMode && !drag && hover.it ? rectOf(q(`[data-ei="${hover.it}"]`)) : null;
  const blockInfo = showBlock ? locate(doc, showBlock) : null;
  if (blockInfo && (!blockInfo.c || !blockInfo.b)) blockInfo.b = undefined as unknown as Block;
  const fixed = blockInfo?.b && (blockInfo.b.k === "static");

  const pill = "flex items-center gap-0.5 rounded-lg bg-[#0B1020] text-white shadow-lg ring-1 ring-white/10 px-1 py-0.5 text-[11px]";
  const ib = "p-1 rounded hover:bg-white/15 disabled:opacity-30";

  return (
    <div ref={wrap} className="eb-canvas relative mx-auto" style={{ width: width === "desktop" ? "100%" : 390 }} onMouseLeave={() => !menu && setHover({})}>
      <iframe
        ref={frame}
        title="Email editor"
        className="block w-full border-0 bg-white"
        style={{ height: 600 }}
        onLoad={() => {
          // some browsers finish loading the blank page after the first write: write again
          if (!fd()?.querySelector("[data-es], table, p")) setForce((x) => x + 1);
        }}
      />

      {/* hovered section: rail on the left */}
      {sRect && hover.s !== undefined && (
        <>
          <div className="absolute pointer-events-none rounded-sm" style={{ left: sRect.x, top: sRect.y, width: sRect.w, height: sRect.h, boxShadow: "inset 0 0 0 1px rgba(44,78,245,.45)" }} />
          <div className="absolute z-20 flex flex-col items-center gap-0.5 rounded-lg bg-[#2C4EF5] text-white shadow-lg p-0.5" style={{ left: Math.max(2, sRect.x - 34), top: sRect.y + 4 }}>
            <span className="text-[9px] font-semibold uppercase tracking-wide px-0.5 py-0.5 [writing-mode:vertical-rl] rotate-180 select-none">{SECTION_LABELS[doc.sections[+hover.s]?.k] || "Section"}</span>
            <button type="button" title="Move section up" className={ib} onClick={() => sectionOp(+hover.s!, "up")} disabled={+hover.s === 0}>
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button type="button" title="Move section down" className={ib} onClick={() => sectionOp(+hover.s!, "down")} disabled={+hover.s === doc.sections.length - 1}>
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <button type="button" title="Duplicate section" className={ib} onClick={() => sectionOp(+hover.s!, "dup")}>
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button type="button" title="Delete section" className={ib} onClick={() => sectionOp(+hover.s!, "del")} disabled={doc.sections.length === 1}>
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button type="button" title="Add a section below" className={ib} onClick={() => setMenu({ t: "section", index: +hover.s! + 1, x: Math.max(2, sRect.x - 34) + 30, y: sRect.y + 4 })}>
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </>
      )}

      {/* selected (not hovered) block */}
      {selRect && <div className="absolute pointer-events-none rounded-sm" style={{ left: selRect.x - 2, top: selRect.y - 2, width: selRect.w + 4, height: selRect.h + 4, boxShadow: "0 0 0 2px #e8542b" }} />}

      {/* hovered block: outline, toolbar, + */}
      {bRect && showBlock && blockInfo?.b && (
        <>
          <div
            className="absolute pointer-events-none rounded-sm"
            style={{ left: bRect.x - 2, top: bRect.y - 2, width: bRect.w + 4, height: bRect.h + 4, boxShadow: showBlock === selected ? "0 0 0 2px #e8542b" : "0 0 0 1px #e8542b" }}
          />
          {!fixed && (
            <div className={`absolute z-30 ${pill}`} style={{ left: Math.max(2, bRect.x + bRect.w - 2), top: bRect.y - 2, transform: "translateX(-100%)" }}>
              <span title="Drag to move" className="p-1 cursor-grab active:cursor-grabbing touch-none" onPointerDown={(e) => startDrag(e, showBlock)}>
                <GripVertical className="w-3.5 h-3.5" />
              </span>
              <span className="px-1 font-medium opacity-80 select-none">{label(blockInfo.b.k)}</span>
              <button type="button" title="Move up" className={ib} onClick={() => moveBlock(showBlock, -1)} disabled={blockInfo.i === 0}>
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button type="button" title="Move down" className={ib} onClick={() => moveBlock(showBlock, 1)} disabled={blockInfo.i === blockInfo.c.blocks.length - 1}>
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
              {hasSettings(blockInfo.b) && (
                <button type="button" title="Links & images" className={ib} onClick={() => setMenu({ t: "settings", bid: showBlock, x: bRect.x + bRect.w - 260, y: bRect.y + 26 })}>
                  <Settings2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button type="button" title="Duplicate" className={ib} onClick={() => dupBlock(showBlock)}>
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button type="button" title="Delete" className={ib} onClick={() => removeBlock(showBlock)}>
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {(ADDABLE[blockInfo.c?.k] || []).length > 0 && (
            <button
              type="button"
              title="Add a component here"
              className="absolute z-30 w-6 h-6 -ml-3 -mt-3 rounded-full bg-[#e8542b] text-white shadow-lg flex items-center justify-center hover:scale-110 transition-transform"
              style={{ left: bRect.x + bRect.w / 2, top: bRect.y + bRect.h }}
              onClick={() => setMenu({ t: "insert", cid: parentId(showBlock), index: blockInfo.i + 1, x: bRect.x + bRect.w / 2 - 130, y: bRect.y + bRect.h + 14 })}
            >
              <Plus className="w-4 h-4" />
            </button>
          )}
        </>
      )}

      {/* list item toolbar (speakers, dot list, stories) */}
      {iRect && hover.it && (
        <div className={`absolute z-30 ${pill}`} style={{ left: iRect.x + 2, top: iRect.y + 2 }}>
          <span className="px-1 opacity-70 select-none">{KINDS[locate(doc, hover.it.split(":")[0]).b?.k || ""]?.itemLabel || "Item"}</span>
          <button type="button" title="Move up" className={ib} onClick={() => itemOp(hover.it!, "up")}>
            <ArrowUp className="w-3 h-3" />
          </button>
          <button type="button" title="Move down" className={ib} onClick={() => itemOp(hover.it!, "down")}>
            <ArrowDown className="w-3 h-3" />
          </button>
          <button type="button" title="Duplicate (add another)" className={ib} onClick={() => itemOp(hover.it!, "dup")}>
            <Copy className="w-3 h-3" />
          </button>
          <button type="button" title="Remove" className={ib} onClick={() => itemOp(hover.it!, "del")}>
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* empty-section helper: + at the top of a section with no blocks */}
      {editMode &&
        doc.sections.map((s, si) =>
          s.blocks.length === 0 && (ADDABLE[s.k] || []).length ? (
            (() => {
              const r = rectOf(sectionEl(String(si)));
              return r ? (
                <button
                  key={si}
                  type="button"
                  className="absolute z-20 text-xs px-3 py-1.5 rounded-full bg-[#e8542b] text-white shadow"
                  style={{ left: r.x + r.w / 2 - 50, top: r.y + 12 }}
                  onClick={() => setMenu({ t: "insert", cid: String(si), index: 0, x: r.x + r.w / 2 - 130, y: r.y + 44 })}
                >
                  + Add content
                </button>
              ) : null;
            })()
          ) : null,
        )}

      {/* add a section at the very end */}
      {editMode && (
        <div className="flex justify-center py-4 bg-[#EEF0F3]">
          <button
            type="button"
            className="text-xs font-medium px-3 py-1.5 rounded-full border border-dashed border-slate-400 text-slate-600 hover:bg-white"
            onClick={(e) => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              const w = wrap.current!.getBoundingClientRect();
              setMenu({ t: "section", index: doc.sections.length, x: r.left - w.left, y: r.top - w.top - 8 - 220 });
            }}
          >
            + Add section
          </button>
        </div>
      )}

      {/* drop indicator */}
      {drag?.target && (
        <div className="absolute z-40 pointer-events-none h-[3px] rounded-full bg-[#e8542b] shadow-[0_0_0_3px_rgba(232,84,43,.25)]" style={{ left: drag.target.x, top: drag.target.y - 1, width: drag.target.w }} />
      )}
      {drag && <div className="absolute inset-0 z-30 cursor-grabbing" />}

      {/* selection toolbar */}
      {selBar && editMode && !menu && (
        <div className={`absolute z-40 ${pill} -translate-x-1/2 -translate-y-full`} style={{ left: selBar.x, top: selBar.y }} onMouseDown={(e) => e.preventDefault()}>
          <button
            type="button"
            title="Bold (Ctrl/⌘ B)"
            className={ib}
            onClick={() => {
              const d = fd();
              const r = savedRange.current;
              if (!d || !r) return;
              const s = d.getSelection();
              s?.removeAllRanges();
              s?.addRange(r);
              d.execCommand("bold");
              const host = (r.commonAncestorContainer.nodeType === 1 ? (r.commonAncestorContainer as Element) : r.commonAncestorContainer.parentElement)?.closest<HTMLElement>("[data-ef]");
              if (host) commitField(host);
            }}
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button type="button" title="Link (Ctrl/⌘ K)" className={ib} onClick={openLinkCreate}>
            <LinkIcon className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* popovers */}
      {menu && (
        <div className="absolute z-50" style={{ left: Math.max(4, Math.min(menu.x, (wrap.current?.clientWidth || 600) - 280)), top: Math.max(4, menu.y) }}>
          {menu.t === "insert" && (
            <Pop title="Add a component" onClose={() => setMenu(null)}>
              <div className="grid grid-cols-1 gap-0.5 max-h-[320px] overflow-auto">
                {(ADDABLE[getContainer(doc, parse(menu.cid))?.k] || []).map((k) => (
                  <button key={k} type="button" onClick={() => insertBlock(menu.cid, menu.index, k)} className="text-left px-2.5 py-1.5 rounded-md hover:bg-slate-100">
                    <span className="block text-[13px] font-medium text-slate-900">{label(k)}</span>
                    <span className="block text-[11px] text-slate-500">{KIND_HINTS[k] || ""}</span>
                  </button>
                ))}
              </div>
            </Pop>
          )}
          {menu.t === "section" && (
            <Pop title="Add a section" onClose={() => setMenu(null)}>
              <div className="grid grid-cols-1 gap-0.5">
                {(doc.base === "plain" ? ["plain-letter"] : doc.base === "newsletter" ? [...ADDABLE_SECTIONS, "nl-header"] : ADDABLE_SECTIONS).map((k) => (
                  <button key={k} type="button" onClick={() => addSection(menu.index, k)} className="text-left px-2.5 py-1.5 rounded-md hover:bg-slate-100 text-[13px] font-medium text-slate-900">
                    {SECTION_LABELS[k] || k}
                  </button>
                ))}
              </div>
            </Pop>
          )}
          {menu.t === "link" && <LinkPop href={menu.href} create={menu.create} onApply={(u) => applyLink(u, menu.create)} onRemove={() => applyLink("", false)} onClose={() => setMenu(null)} />}
          {menu.t === "settings" && <SettingsPop doc={doc} lib={lib} bid={menu.bid} item={menu.item} only={menu.only} onChange={onChange} onClose={() => setMenu(null)} />}
        </div>
      )}
    </div>
  );
}

/* ---------- popovers ---------- */

function hasSettings(b: Block): boolean {
  if (isContainer(b)) return false;
  const spec = KINDS[b.k];
  return !!spec && [...spec.fields, ...(spec.item || [])].some((f) => f.kind === "url" || f.key === "alt" || f.key === "height");
}

function Pop({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    // click anywhere else in the app closes it (clicks inside the email are handled by the canvas)
    const m = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && close.current();
    window.addEventListener("keydown", k);
    const t = setTimeout(() => window.addEventListener("mousedown", m), 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", k);
      window.removeEventListener("mousedown", m);
    };
  }, []);
  return (
    <div ref={box} className="w-[270px] rounded-xl bg-white text-slate-900 shadow-2xl ring-1 ring-black/10 p-2">
      <div className="flex items-center justify-between px-1 pb-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{title}</span>
        <button type="button" title="Close" onClick={onClose} className="p-1 rounded hover:bg-slate-100 text-slate-500">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      {children}
    </div>
  );
}

const inputCls = "w-full text-[13px] px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-900 outline-none focus:border-[#e8542b] focus:ring-2 focus:ring-[#e8542b]/20";

function LinkPop({ href, create, onApply, onRemove, onClose }: { href: string; create: boolean; onApply: (u: string) => void; onRemove: () => void; onClose: () => void }) {
  const [v, setV] = useState(href);
  return (
    <Pop title={create ? "Add link" : "Link"} onClose={onClose}>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          onApply(v);
        }}
      >
        <input autoFocus className={`${inputCls} font-mono text-xs`} value={v} onChange={(e) => setV(e.target.value)} placeholder="https://" onFocus={(e) => e.currentTarget.select()} />
        <div className="flex items-center gap-1.5">
          <button type="submit" className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-[#e8542b] text-white">
            {create ? "Add link" : "Save"}
          </button>
          {!create && (
            <>
              <a href={v} target="_blank" rel="noreferrer" title="Open" className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600">
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <button type="button" title="Remove link" onClick={onRemove} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600">
                <Unlink className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </form>
    </Pop>
  );
}

/** Picture size: − / width / + / reset (px; height follows). */
function SizeRow({ b, lib, bid, onChange }: { b: Leaf; lib: Lib; bid: string; onChange: Change }) {
  const base = baseImgWidth(lib, b);
  const max = maxImgWidth(lib, b);
  const cur = b.size || base;
  const setSize = (n: number) =>
    onChange(
      (d) => {
        const t = locate(d, bid).b as Leaf;
        const v = Math.max(16, Math.min(max, Math.round(n)));
        if (v === base) delete t.size;
        else t.size = v;
      },
      { key: `${bid}|size` },
    );
  const step = Math.max(4, Math.round(base * 0.1));
  return (
    <div>
      <span className="block text-[11px] text-slate-500 mb-1">Size (width in px; height follows)</span>
      <div className="flex items-center gap-1">
        <button type="button" title="Smaller" onClick={() => setSize(cur - step)} className="w-8 h-8 shrink-0 rounded-lg border border-slate-200 hover:bg-slate-50 text-sm font-semibold">
          −
        </button>
        <DraftInput className={`${inputCls} !w-16 shrink-0 text-center`} value={String(cur)} onCommit={(val) => setSize(parseInt(val, 10) || base)} />
        <button type="button" title="Bigger" onClick={() => setSize(cur + step)} className="w-8 h-8 shrink-0 rounded-lg border border-slate-200 hover:bg-slate-50 text-sm font-semibold">
          +
        </button>
        <input type="range" min={16} max={max} value={cur} onChange={(e) => setSize(+e.target.value)} className="flex-1 accent-[#e8542b]" />
        {b.size && (
          <button type="button" title={`Back to ${base}px`} onClick={() => setSize(base)} className="text-[11px] text-slate-500 underline px-1">
            Reset
          </button>
        )}
      </div>
    </div>
  );
}

function SettingsPop({ doc, lib, bid, item, only, onChange, onClose }: { doc: Doc; lib: Lib; bid: string; item?: number; only?: string; onChange: Change; onClose: () => void }) {
  const { b } = locate(doc, bid);
  if (!b || isContainer(b)) return null;
  const spec = KINDS[b.k];
  if (!spec) return null;
  const list = isList(b);
  const items = list ? (item !== undefined ? [item] : (b as List).items.map((_, i) => i)) : [-1];
  const fieldsFor = (specs: FieldSpec[], v: string[]) => {
    const fs = specs.filter((f) => f.kind === "url" || f.key === "alt" || f.key === "height");
    if (!only) return fs;
    const hit = fs.filter((f) => f.kind === "url" && decodeEntities(v[f.slot] || "") === only);
    // the matching URL plus its image / alt companions
    if (!hit.length) return fs;
    const isImg = hit.some((f) => f.key === "image" || f.key === "photo");
    return fs.filter((f) => hit.includes(f) || (isImg && (f.key === "alt" || f.key === "url")));
  };
  const set = (j: number, f: FieldSpec, val: string) =>
    onChange(
      (d) => {
        const bb = locate(d, bid).b as Leaf | List;
        const target = j < 0 ? (bb as Leaf) : (bb as List).items[j];
        let html = f.kind === "url" ? escAttr(val) : encodeText(val);
        if (f.key === "height") html = String(Math.max(4, Math.min(200, parseInt(val, 10) || 0)) || 32);
        if (target.v[f.slot] === html) return false;
        setField(target, f, html);
      },
      { key: `${bid}:${j}|${f.slot}` },
    );
  return (
    <Pop title={spec.label} onClose={onClose}>
      <div className="space-y-3 max-h-[360px] overflow-auto pr-0.5">
        {items.map((j) => {
          const v = j < 0 ? (b as Leaf).v : (b as List).items[j].v;
          const fs = fieldsFor(j < 0 ? spec.fields : spec.item || [], v);
          return (
            <div key={j} className="space-y-2">
              {j >= 0 && items.length > 1 && <p className="text-[11px] font-semibold text-slate-500">{(spec.itemLabel || "Item") + " " + (j + 1)}</p>}
              {j < 0 && SIZABLE.has(b.k) && <SizeRow b={b as Leaf} lib={lib} bid={bid} onChange={onChange} />}
              {fs.map((f) =>
                f.key === "height" ? (
                  <div key={f.slot}>
                    <span className="block text-[11px] text-slate-500 mb-1">Space (px)</span>
                    <div className="flex gap-1">
                      {[16, 24, 32, 48, 64].map((h) => (
                        <button
                          key={h}
                          type="button"
                          onClick={() => set(j, f, String(h))}
                          className={`flex-1 text-xs py-1.5 rounded-lg border ${String(h) === v[f.slot] ? "bg-[#e8542b] text-white border-[#e8542b]" : "border-slate-200 hover:bg-slate-50"}`}
                        >
                          {h}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <label key={f.slot} className="block">
                    <span className="block text-[11px] text-slate-500 mb-1">{f.label}</span>
                    <DraftInput
                      className={`${inputCls} ${f.kind === "url" ? "font-mono text-xs" : ""}`}
                      value={decodeEntities(v[f.slot] ?? "")}
                      onCommit={(val) => set(j, f, val)}
                      placeholder={f.kind === "url" ? "https://" : ""}
                    />
                    {(f.key === "image" || f.key === "photo") && (
                      <span className="block mt-1 text-[10px] text-slate-400">Use a hosted image URL (CDN Uploader gives you one). {f.key === "photo" ? "Square, 144×144 or larger." : "Twice the shown width looks sharp."}</span>
                    )}
                  </label>
                ),
              )}
            </div>
          );
        })}
      </div>
    </Pop>
  );
}

/** Input that commits on blur / Enter (so the canvas isn't rebuilt on every key). */
function DraftInput({ value, onCommit, className, placeholder }: { value: string; onCommit: (v: string) => void; className: string; placeholder?: string }) {
  const d = useDraft(value, onCommit);
  return (
    <input
      className={className}
      value={d.value}
      placeholder={placeholder}
      onChange={(e) => d.onChange(e.target.value)}
      onBlur={d.onBlur}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          d.commit();
        }
      }}
    />
  );
}
