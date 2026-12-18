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

/* eslint-disable @typescript-eslint/no-unused-vars, no-irregular-whitespace, no-misleading-character-class -- ported from the standalone email tool; kept close to the source (zero-width characters in the regexes are intended) */

// Ported from the standalone Choreo email tool (Choreo-email-builder @ cdf7d56).

/**
 * Turns an old email (HTML, .eml or text) into a short content outline — in
 * code, in the browser. Only this outline (a few KB) goes to the AI, never the
 * old email's table soup, so a revamp costs a fraction of the tokens.
 *
 *   PREHEADER: …        hidden inbox preview text
 *   # Heading           h1–h3 or large text
 *   Paragraph with [link text](https://…) and /bold/ words
 *   - list item
 *   [BUTTON] Label -> https://…
 *   [IMAGE] alt | https://src | 640x300
 *   a <form> (survey) → [BUTTON] Share your feedback -> its browser link (Google Forms viewform)
 * Footer boilerplate (unsubscribe, privacy, address, ©) and tracking pixels are dropped.
 */
import { FORM_REFS, extractForm } from "./form";
import { rebrandCompact, rebrandText, rebrandUrl } from "./rebrand";

const BLOCK = new Set(["P", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "TD", "TH", "DIV", "TABLE", "TR", "UL", "OL", "BLOCKQUOTE", "CENTER", "SECTION", "ARTICLE", "HEADER", "FOOTER"]);
export const BOILER = /unsubscribe|privacy policy|all rights reserved|©|&copy;|manage (your )?preferences|view (it )?(in your browser|online)|this (e)?mail was sent|you are receiving this|update your preferences|stonelake|^\s*(contact us|get support)\s*$/i;

/** Pull the HTML part out of an .eml (handles quoted-printable). */
export function emlToHtml(raw: string): string {
  let s = raw;
  const qp = /Content-Transfer-Encoding:\s*quoted-printable/i.test(s);
  const i = s.search(/<html[\s>]/i);
  const j = s.search(/<\/html>/i);
  if (i >= 0) s = s.slice(i, j > i ? j + 7 : undefined);
  if (qp) {
    s = s.replace(/=\r?\n/g, "");
    s = s.replace(/(=[0-9A-F]{2})+/gi, (m) => {
      try {
        return decodeURIComponent(m.replace(/=/g, "%"));
      } catch {
        return m;
      }
    });
  }
  return s;
}

const clean = (s: string) => s.replace(/ /g, " ").replace(/[ \t\r\n]+/g, " ").trim();

function styleOf(el: Element) {
  return (el.getAttribute("style") || "").toLowerCase();
}
function hidden(el: Element) {
  const st = styleOf(el);
  return /display\s*:\s*none|mso-hide\s*:\s*all|max-height\s*:\s*0|opacity\s*:\s*0/.test(st);
}
export function fontPx(el: Element | null): number {
  for (let e = el; e && e.tagName !== "BODY"; e = e.parentElement) {
    const m = styleOf(e).match(/font-size\s*:\s*(\d+(?:\.\d+)?)px/);
    if (m) return +m[1];
  }
  return 16;
}
export function isButton(a: Element): boolean {
  const st = styleOf(a) + " " + styleOf(a.parentElement as Element);
  const td = a.closest("td");
  return (
    /background(-color)?\s*:\s*#|padding\s*:\s*\d|border-radius|display\s*:\s*(inline-)?block/.test(st) ||
    !!(td && td.getAttribute("bgcolor") && clean(td.textContent || "") === clean(a.textContent || "")) ||
    /\b(btn|button|cta)\b/i.test(a.getAttribute("class") || "")
  );
}

/** Inline text of an element: links → [text](url), bold → /text/. */
function inlineText(el: Node): string {
  let out = "";
  el.childNodes.forEach((n) => {
    if (n.nodeType === 3) out += n.textContent || "";
    else if (n.nodeType === 1) {
      const e = n as Element;
      if (hidden(e) || e.tagName === "STYLE" || e.tagName === "SCRIPT") return;
      if (e.tagName === "BR") out += "\n";
      else if (e.tagName === "A") {
        const t = clean(inlineText(e));
        const href = e.getAttribute("href") || "";
        out += t && /^(https?:|mailto:|\{\{)/i.test(href) ? `[${t}](${href})` : t;
      } else if (e.tagName === "IMG") {
        /* images are listed separately */
      } else {
        const t = inlineText(e);
        const bold = /^(B|STRONG)$/.test(e.tagName) || /font-weight\s*:\s*(bold|[6-9]00)/.test(styleOf(e));
        out += bold && clean(t) ? ` /${clean(t)}/ ` : t;
      }
    }
  });
  return out;
}

const hasBlockChildWithText = (el: Element): boolean =>
  Array.from(el.children).some((c) => (BLOCK.has(c.tagName) && clean(c.textContent || "")) || hasBlockChildWithText(c));

function bgHex(el: Element): string | null {
  const a = el.getAttribute("bgcolor") || (styleOf(el).match(/background(?:-color)?\s*:\s*(#[0-9a-f]{3,6})/) || [])[1];
  if (!a || !/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(a)) return null;
  const h = a.length === 4 ? "#" + a.slice(1).split("").map((x) => x + x).join("") : a;
  return h.toLowerCase();
}
function lumOf(h: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * `layout: true` adds the old design's structure for a rebuild:
 *   [BAND dark|light|colour #hex] … [/BAND]   a background band (hero, panel)
 *   [COLUMNS n] … [/COLUMNS]                   side-by-side cells
 */
export function extractOutline(input: string, opts: { layout?: boolean } = {}): string {
  const html = /^(From|Subject|Content-Type|MIME-Version|Received):/m.test(input.slice(0, 2000)) ? emlToHtml(input) : input;
  if (!/<[a-z][\s\S]*>/i.test(html)) return input.trim().slice(0, 20000); // plain text
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, style, noscript, head meta, head link").forEach((e) => e.remove());
  const lines: string[] = [];
  const title = clean(doc.querySelector("title")?.textContent || "");
  if (title && !/^\{\{.*\}\}$/.test(title)) lines.push(`SUBJECT: ${title}`);

  // preheader: the first hidden block with real text
  const pre = Array.from(doc.body?.querySelectorAll("div, span, td") || []).find((e) => hidden(e) && clean(e.textContent || "").replace(/[‌͏﻿ \s]/g, "").length > 8);
  if (pre) lines.push(`PREHEADER: ${clean(pre.textContent || "").replace(/[‌͏﻿ ]+/g, "").trim()}`);

  const seen = new Set<string>();
  const push = (s: string) => {
    const k = s.toLowerCase();
    if (!s || seen.has(k)) return;
    seen.add(k);
    lines.push(s);
  };

  const totalText = clean(doc.body?.textContent || "").length || 1;
  // forms: read by code (exact field names, options, hidden inputs); the outline only shows a summary line where they were
  FORM_REFS.length = 0;
  const formAt = new Map<Element, number>();
  const formDone = new Set<number>();
  doc.querySelectorAll("form").forEach((form) => {
    const r = extractForm(form as HTMLFormElement);
    if (!r) return;
    const { t: _t, ...spec } = rebrandCompact({ t: "form", ...r.spec }); // WSO2 → Choreo Labs in the question texts (names / values / action kept)
    r.spec = spec as typeof r.spec;
    const n = FORM_REFS.push(r.spec);
    const inQ = r.regions.reduce((s, e) => s + clean(e.textContent || "").length, 0);
    if (clean(form.textContent || "").length - inQ < 500) formAt.set(form, n); // a form that wraps the whole email is not skipped
    r.regions.forEach((e) => formAt.set(e, n));
  });
  const walk = (el: Element) => {
    if (hidden(el)) return;
    const fn = formAt.get(el);
    if (fn) {
      if (!formDone.has(fn)) {
        formDone.add(fn);
        // a form becomes a button to the survey (forms don't work in most email apps)
        const f = FORM_REFS[fn - 1];
        const url = f.fallback || f.action;
        if (url) lines.push(`[BUTTON] Share your feedback -> ${url}`);
      }
      return;
    }
    const tag = el.tagName;
    if (opts.layout && tag !== "IMG" && tag !== "A") {
      // a background band inside the email card (not the page / card itself)
      const bg = bgHex(el);
      const parentBg = el.parentElement ? (() => {
        for (let e: HTMLElement | null = el.parentElement; e; e = e.parentElement) {
          const b = bgHex(e);
          if (b) return b;
        }
        return null;
      })() : null;
      // the page / card wrappers hold (almost) all of the email's text: they're layout, not bands
      const isLayout = clean(el.textContent || "").length >= 0.8 * totalText;
      const txt = clean(el.textContent || "");
      const hasStuff = txt || el.querySelector("img");
      const isButtonBox = txt.length <= 40 && !!el.querySelector("a") && !el.querySelector("img");
      let mark: string | null = null;
      if (bg && bg !== parentBg && !isLayout && hasStuff && !isButtonBox) {
        const L = lumOf(bg);
        mark = L < 0.12 ? "dark" : L > 0.8 ? "light" : `colour ${bg}`;
      }
      // side-by-side cells
      let cols = 0;
      if (tag === "TR") cols = Array.from(el.children).filter((c) => /^T[DH]$/.test(c.tagName) && (clean(c.textContent || "") || c.querySelector("img"))).length;
      else if (tag === "TD" || tag === "DIV") {
        const kids = Array.from(el.children).filter((c) => /inline-block/.test(styleOf(c)) && (clean(c.textContent || "") || c.querySelector("img")));
        if (kids.length >= 2) cols = kids.length;
      }
      if (mark || cols >= 2) {
        const start = lines.length;
        const open = mark ? `[BAND ${mark}]` : `[COLUMNS ${cols}]`;
        lines.push(open);
        if (mark && cols >= 2) lines.push(`[COLUMNS ${cols}]`);
        inner(el);
        if (lines.length === start + 1 + (mark && cols >= 2 ? 1 : 0)) {
          // nothing kept inside: a band holding only the old logo / an image still tells the layout
          lines.length = start;
          const top = lines.every((l) => /^(SUBJECT|PREHEADER):/.test(l));
          if (mark && top && el.querySelector("img")) lines.push(`[BAND ${mark}] (old logo / image only) [/BAND]`);
        } else {
          if (mark && cols >= 2) lines.push("[/COLUMNS]");
          lines.push(mark ? "[/BAND]" : "[/COLUMNS]");
        }
        return;
      }
    }
    inner(el);
  };
  const inner = (el: Element) => {
    const tag = el.tagName;
    if (tag === "IMG") {
      const src = el.getAttribute("src") || "";
      const w = +(el.getAttribute("width") || 0);
      const h = +(el.getAttribute("height") || 0);
      const alt = clean(el.getAttribute("alt") || "");
      if (!src || (w && w <= 2) || (h && h <= 2) || /spacer|pixel|track|open\./i.test(src)) return;
      // brand chrome is rebuilt by the template: drop logos, social icons, watermarks
      if (/logo|social|footer|watermark|mailer-icons|twitter|facebook|linkedin|instagram|youtube/i.test(src + " " + alt) && !(w >= 300)) return;
      const link = el.closest("a")?.getAttribute("href");
      push(`[IMAGE] ${alt || "(no alt)"} | ${src}${w || h ? ` | ${w || "?"}x${h || "?"}` : ""}${link ? ` | links to ${link}` : ""}`);
      return;
    }
    if (tag === "A" && isButton(el) && clean(el.textContent || "")) {
      const t = clean(inlineText(el)).replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
      if (t && !BOILER.test(t)) push(`[BUTTON] ${t} -> ${el.getAttribute("href") || ""}`);
      el.querySelectorAll("img").forEach(walk);
      return;
    }
    const leaf = (BLOCK.has(tag) || tag === "SPAN" || tag === "FONT") && !hasBlockChildWithText(el);
    if (leaf && clean(el.textContent || "")) {
      // buttons and images inside this leaf come first
      el.querySelectorAll("img").forEach(walk);
      const btns = Array.from(el.querySelectorAll("a")).filter(isButton);
      if (btns.length && btns.every((b) => clean(b.textContent || "") ) && clean(el.textContent || "") === clean(btns.map((b) => b.textContent).join(" "))) {
        btns.forEach(walk);
        return;
      }
      const t = inlineText(el)
        .split("\n")
        .map((l) => clean(l).replace(/\/\s+([^/]+?)\s+\//g, "/$1/"))
        .filter(Boolean)
        .join("\n");
      if (!t || BOILER.test(t)) return;
      if (tag === "LI" || el.closest("li")) return push(`- ${t}`);
      const big = /^H[1-3]$/.test(tag) || fontPx(el) >= 22;
      push(big ? `# ${t}` : t);
      return;
    }
    Array.from(el.children).forEach(walk);
  };
  if (doc.body) Array.from(doc.body.children).forEach(walk);
  // WSO2 → Choreo Labs and wso2.com → choreolabs.com in the content (image addresses are kept)
  const out = lines.map((l) => (l.startsWith("[IMAGE]") ? l.replace(/(\| links to )(\S+)$/, (_m, a, u) => a + rebrandUrl(u)) : rebrandText(l)));
  return (opts.layout ? unwrapBands(out) : out).join("\n").slice(0, 20000);
}

/** Drop a band whose only content is other bands (e.g. a grey table used as a border around a card). */
function unwrapBands(lines: string[]): string[] {
  const isOpen = (l: string) => /^\[BAND [^\]]*\]$/.test(l);
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < lines.length && !changed; i++) {
      if (!isOpen(lines[i])) continue;
      let depth = 0;
      let onlyBands = true;
      let end = -1;
      for (let j = i + 1; j < lines.length; j++) {
        const l = lines[j];
        if (isOpen(l)) depth++;
        else if (l === "[/BAND]") {
          if (depth === 0) {
            end = j;
            break;
          }
          depth--;
        } else if (depth === 0 && !/^\[BAND .*\[\/BAND\]$/.test(l)) onlyBands = false;
      }
      if (end > 0 && onlyBands) {
        lines = [...lines.slice(0, i), ...lines.slice(i + 1, end), ...lines.slice(end + 1)];
        changed = true;
      }
    }
  }
  return lines;
}
