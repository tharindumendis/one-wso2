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

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars, no-irregular-whitespace -- ported from the standalone email tool; kept close to the source (zero-width characters in the regexes are intended) */

// Ported from the standalone Choreo email tool (Choreo-email-builder @ cdf7d56).

/**
 * Email Builder engine — no AI, no network.
 *
 * The Choreo Labs Email templates are pre-split (scripts/build-email-library.py)
 * into reusable patterns with ⟦n⟧ slots. An email is a Doc: chrome prefix /
 * suffix (head, top bar, footer — never edited), and sections made of blocks.
 * render() fills the patterns, so an untouched built-in template renders
 * byte-for-byte identical to the original file.
 */

export interface Leaf { k: string; p: string; v: string[]; /** image shown width in px (image blocks), when changed */ size?: number; id?: string }
/** Blocks with one picture whose size can be changed. */
export const SIZABLE = new Set(["badge", "banner", "logo", "image", "signature-photo"]);
/** The picture's width as the template draws it. */
export function baseImgWidth(lib: Lib, b: Leaf): number {
  const m = /<img\b[^>]*\bwidth="(\d+)"/.exec(pat(lib, b.p));
  return m ? +m[1] : 120;
}
/** Largest width a picture may take in its block. */
export function maxImgWidth(lib: Lib, b: Leaf): number {
  if (b.k === "signature-photo") return 160;
  if (b.k === "banner") return 640;
  if (b.k === "image") return baseImgWidth(lib, b);
  return 544;
}
/** Draw the first picture of a block at `size` px wide (height follows; fluid pictures stay fluid up to it). */
function sizeImg(h: string, size: number): string {
  return h.replace(/<img\b[^>]*>/, (tag) => {
    const w0 = +(/\bwidth="(\d+)"/.exec(tag)?.[1] || 0);
    if (!(w0 > 0)) return tag;
    const k = size / w0;
    const S = Math.round(size);
    return tag
      .replace(/\bwidth="\d+"/, `width="${S}"`)
      .replace(/\bheight="(\d+)"/, (_m, v) => `height="${Math.round(+v * k)}"`)
      .replace(/([;"\s])width:\s*(\d+)px/, (_m, a) => `${a}width:${S}px`)
      .replace(/max-width:\s*\d+px/, `max-width:${S}px`)
      .replace(/([;"\s])height:\s*(\d+)px/, (_m, a, v) => `${a}height:${Math.round(+v * k)}px`);
  });
}
export interface ListItem { pos?: string; p?: string; v: string[] }
export interface List { k: string; head: string; foot: string; tail: string; items: ListItem[]; fam?: Record<string, string>; id?: string }
/** a section, or a block that holds blocks. `id` (sections and blocks) names it in AI change paths: see ensureIds */
export interface Container { k: string; shell: string; blocks: Block[]; id?: string }
export type Block = Leaf | List | Container;
export interface Doc {
  base: string;
  prefix: string;
  preheader: string[];
  sections: Container[];
  suffix: string;
  /** Old saved emails may carry company fields; the footer ignores them (see FOOTER_FIXED). */
  company?: Company;
  /** Locked parts edited after unlocking with the code: "View online" and the footer texts. */
  chrome?: Chrome;
}
export interface Chrome {
  /** hide the "View online" link */
  voHide?: boolean;
  /** "View online" link text */
  voLabel?: string;
  /** footer texts by position: "a0".. = footer links, "p0".. = footer lines; "" = removed */
  foot?: Record<string, string>;
}
export interface Company {
  name?: string;
  legal?: string;
  address?: string;
}
/** The footer's legal lines are fixed copy, not editable. The templates still carry the design system's {{company_*}}
 *  placeholders; they are replaced here (preview and export) so every email gets exactly these three lines:
 *    "You are receiving this email because you have shown interest in Choreo Labs. You can …"
 *    "This mail was sent by {{Recipient.WSO2_Address_Field}}"
 *    "© {{current_year}} Choreo Labs LLC. All Rights Reserved."
 *  `Doc.company` (older saved emails) is ignored. */
export const FOOTER_FIXED = {
  name: "Choreo Labs",
  legal: "Choreo Labs LLC",
  sentBy: "This mail was sent by {{Recipient.WSO2_Address_Field}}",
};
const SENT_BY = /This mail was sent by (?:\{\{company_legal_name\}\}|WSO2 LLC)\.?\s*(?:\{\{company_address\}\}|\{\{\{Organization\.Address\}\}\})/g;

/* ----- locked parts: "View online" and the footer (editable only after unlocking with the code) ----- */
const SEP = /<span(?: class="sep")? style="color:#B4B9C5;">[^<]*\|[^<]*<\/span>/;
const GONE = "\u2063GONE\u2063";
const cfAttr = (key: string, edit: boolean, unlocked: boolean) => (edit ? ` data-cf="${key}"${unlocked ? ' contenteditable="true" spellcheck="true"' : ""}` : "");
/** The footer with its edits (links "a0"…, lines "p0"…). In the editor every editable piece carries data-cf. */
export function footerWith(html: string, ch: Chrome | undefined, edit: boolean, unlocked: boolean): string {
  const foot = ch?.foot || {};
  let ai = 0, pi = 0;
  let out = html.replace(/(<a\b[^>]*class="foot-link[^"]*"[^>]*)>([\s\S]*?)<\/a>/g, (_m, open, inner) => {
    const key = `a${ai++}`;
    const v = foot[key];
    if (v === "") return GONE;
    return `${open}${cfAttr(key, edit, unlocked)}>${v ?? inner}</a>`;
  });
  out = out.replace(/(<p\b[^>]*)>([\s\S]*?)<\/p>/g, (m, open, inner) => {
    if (/foot-link|data-cf=|\u2063/.test(inner)) return m; // the plain template keeps its links inside a <p>
    const key = `p${pi++}`;
    const v = foot[key];
    if (v === "") return "";
    return `${open}${cfAttr(key, edit, unlocked)}>${v ?? inner}</p>`;
  });
  // a removed link takes its separator with it
  const sep = SEP.source;
  out = out.replace(new RegExp(`${GONE}\\s*${sep}\\s*`, "g"), "").replace(new RegExp(`\\s*${sep}\\s*${GONE}`, "g"), "").split(GONE).join("");
  return out.replace(/<p\b[^>]*>\s*<\/p>/g, "");
}
/** The head with "View online" hidden or relabelled. */
export function headWith(head: string, ch: Chrome | undefined, edit: boolean, unlocked: boolean): string {
  return head.replace(/(<td[^>]*class="dm-viewonline"[^>]*>)([\s\S]*?)(<\/td>)/, (_m, a, inner, z) => {
    if (ch?.voHide) return edit && unlocked ? `${a}<span data-cf="vo-hidden" style="opacity:.35; text-decoration:line-through;">${/>([^<]*)<\/a>/.exec(inner)?.[1] || "View online"}</span>${z}` : `<td></td>`;
    const lab = inner.replace(/(<a\b[^>]*)>([^<]*)<\/a>/, (_x: string, o: string, t: string) => `${o}${cfAttr("vo", edit, unlocked)}>${ch?.voLabel ?? t}</a>`);
    return a + lab + z;
  });
}

/** Footer with its fixed text. */
function footer(doc: Doc, lib: Lib, _edit: boolean): string {
  return lib.patterns[doc.suffix]
    .replace(SENT_BY, FOOTER_FIXED.sentBy)
    .split("{{company_name}}").join(FOOTER_FIXED.name)
    .split("{{company_legal_name}}").join(FOOTER_FIXED.legal);
}
/** One built-in template's name and the one line the AI reads about it. */
export interface TemplateInfo {
  id: string;
  name: string;
  use: string;
}

/** The built-in library: the active version from Marketing Ops (Marketing Admin → Email Library). */
export interface Lib {
  patterns: Record<string, string>;
  templates: Record<string, Doc>;
  /** library version, and the templates in dropdown order */
  version?: number;
  info?: TemplateInfo[];
}

export const isContainer = (b: Block): b is Container => "blocks" in b;
export const isList = (b: Block): b is List => "items" in b;

import { KINDS, type FieldSpec } from "./emailSpec";
import { FORM_FEATURES, SAMPLE_FORM, normalizeForm, type FormSpec } from "./form";
import { rebrandHrefs } from "./rebrand";
export { FORM_REFS } from "./form";
/** A form block keeps its whole form as JSON in v[0]. */
/** A survey button (the "button" block) for a form: label "Share your feedback", link = the survey in the browser. */
function formButton(b: Leaf | FormSpec | null, section: string, lib: Lib): Leaf | null {
  const spec = b && "questions" in b ? (b as FormSpec) : formOf(b as Leaf);
  const url = spec ? spec.fallback || spec.action : "";
  if (!url) return null;
  const nb = newBlock("button", section, "generic", lib) as Leaf | null;
  if (!nb || !("v" in nb)) return null;
  nb.v[0] = url.replace(/&(?!amp;)/g, "&amp;").replace(/"/g, "&quot;");
  nb.v[1] = textToHtml("Share your feedback\u00a0\u00a0→");
  return nb;
}
export const formOf = (b: Leaf | undefined): FormSpec | null => {
  try {
    return b && b.v[0] ? (JSON.parse(b.v[0]) as FormSpec) : null;
  } catch {
    return null;
  }
};
export { KINDS, ADDABLE, ADDABLE_SECTIONS, KIND_HINTS, SECTION_LABELS } from "./emailSpec";
export type { FieldSpec, KindSpec } from "./emailSpec";

/* ---------------- rendering ---------------- */

const fill = (pattern: string, v: string[]) => pattern.replace(/⟦(\d+)⟧/g, (_, i) => v[+i] ?? "");

/* Blocks built in code (not in the original templates), using the same design tokens:
   a full-width image, a divider line (the templates' dm-rule hairline) and vertical space. */
const IMG = (w: number) =>
  `              <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"><tr><td style="padding:8px 0 24px;"><a href="⟦0⟧" target="_blank" style="text-decoration:none;"><img src="⟦1⟧" width="${w}" alt="⟦2⟧" style="display:block; width:100%; max-width:${w}px; height:auto; border:0; border-radius:12px; color:#5B6275; font-family:Arial,sans-serif; font-size:14px; line-height:20px;"></a></td></tr></table>`;
export const EXTRA_PATTERNS: Record<string, string> = {
  "image:x": IMG(544),
  "image:tile": IMG(470),
  "divider:x": `              <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"><tr><td style="padding:8px 0 24px; font-size:0; line-height:0;"><table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"><tr><td class="dm-rule" height="1" style="height:1px; border-top:1px solid #E6E8ED; font-size:0; line-height:0; mso-line-height-rule:exactly;">&nbsp;</td></tr></table></td></tr></table>`,
  // AI design tab: the whole body as one block of rows inside a pass-through section
  "custom-shell:x": "⟦inner⟧",
  "html:x": "⟦0⟧",
  "spacer:x": `              <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"><tr><td height="⟦0⟧" style="height:⟦0⟧px; font-size:0; line-height:0; mso-line-height-rule:exactly;">&nbsp;</td></tr></table>`,
};
export const PLACEHOLDER_IMAGE = "https://placehold.co/1088x560/EEF0F3/5B6275/png?text=Your+image";
const EXTRA_DEFAULTS: Record<string, string[]> = {
  image: ["", PLACEHOLDER_IMAGE, "Image description"],
  divider: [],
  spacer: ["32"],
  form: [JSON.stringify(SAMPLE_FORM)],
};
/** Old pattern keys of the no-hero templates (original, then the short-lived 5px navy border), so saved emails still open. */
const RENAMED: Record<string, string> = {
  "letter-shell:1af51372": "letter-shell:4ed00c43", "letter-shell:14151971": "letter-shell:4ed00c43",
  "letter-shell:90cc5517": "letter-shell:7d3157f2", "letter-shell:34eeb025": "letter-shell:7d3157f2",
  "prefix:328c1e55": "prefix:ac576d72", "prefix:ed878acf": "prefix:969e88d7",
};
const pat = (lib: Lib, key: string) => lib.patterns[key] ?? lib.patterns[RENAMED[key]] ?? EXTRA_PATTERNS[key] ?? "";

/** Spacing rules from the design system (README): margins follow the next/previous block. */
function margin(k: string, section: string, prev: string | undefined, next: string | undefined): string | null {
  if (section === "plain-letter") {
    if (k === "paragraph") return next === "button-plain" ? "0" : next === "signature-photo" ? "0 0 4px" : "0 0 16px";
    return null;
  }
  if (section === "tile") {
    if (k === "paragraph") return !next || next === "signature-name" ? "0 0 0px" : "0 0 16px";
    return null;
  }
  if (section === "letter") {
    const list = (x?: string) => x === "learnlist" || x === "linklist" || x === "grouplist";
    if (k === "paragraph") {
      if (list(prev)) return "32px 0 0"; // a closing line under a list
      if (next === "button" || next === "buttons" || next === "signature-name") return "0";
      if (next === "heading" || next === "signoff") return "0 0 32px";
      if (next === "linklist" || next === "grouplist" || next === "form") return "0 0 20px"; // the intro line to a list / form
      if (next === "section-break" || next === "tile") return "0 0 0px"; // they bring their own space
      return "0 0 16px";
    }
    if (k === "heading") return list(prev) ? (next === "button" || next === "buttons" ? "40px 0 0" : "40px 0 20px") : next === "button" || next === "buttons" ? "0" : "0 0 20px"; // a button brings its own 40px above
    if (k === "signoff" && prev === "tile") return "40px 0 16px";
  }
  return null;
}

/* ----- editor markup (only in the editing canvas, never in the exported HTML) ----- */
interface Ctx {
  lib: Lib;
  edit: boolean;
}
const TEXT_KINDS = new Set(["text", "rich", "title"]);
/** Put data-* attributes on the first real tag of a chunk of HTML. */
function tagFirst(html: string, attrs: string): string {
  const re = /<!--[\s\S]*?-->|<([a-zA-Z][a-zA-Z0-9]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (m[1]) return html.slice(0, m.index + m[0].length) + " " + attrs + html.slice(m.index + m[0].length);
  }
  return html;
}
/** Fill a pattern; in edit mode, text slots that sit in element content get an editable wrapper. */
function fillEdit(pattern: string, v: string[], specs: FieldSpec[] | undefined, id: string, ctx: Ctx): string {
  if (!ctx.edit || !specs) return fill(pattern, v);
  const editable = new Map<number, FieldSpec>();
  specs.forEach((f) => TEXT_KINDS.has(f.kind || "text") && editable.set(f.slot, f));
  return pattern.replace(/⟦(\d+)⟧/g, (_m, i, off: number) => {
    const val = v[+i] ?? "";
    const f = editable.get(+i);
    if (!f) return val;
    const before = pattern.slice(0, off);
    const inTag = before.lastIndexOf("<") > before.lastIndexOf(">");
    if (inTag) return val;
    return `<span data-ef="${id}|${f.slot}" data-kind="${f.kind}" data-long="${f.long ? 1 : 0}" contenteditable="true" spellcheck="true">${val}</span>`;
  });
}

function renderList(b: List, id: string, ctx: Ctx): string {
  const { lib } = ctx;
  const n = b.items.length;
  const fam = b.fam || {};
  const pick = (pos: string) =>
    lib.patterns[fam[pos] || (pos === "only" ? fam.first : pos === "middle" ? fam.first : fam.last || fam.first) || fam.first || Object.values(fam)[0]];
  const spec = KINDS[b.k]?.item;
  const body = b.items
    .map((it, i) => {
      const pos = n === 1 ? "only" : i === 0 ? "first" : i === n - 1 ? "last" : "middle";
      const h = fillEdit(pick(pos), it.v, spec, `${id}:${i}`, ctx).replace(/⟦#⟧/g, String(i + 1));
      return ctx.edit ? tagFirst(h, `data-ei="${id}:${i}"`) : h;
    })
    .join("");
  const head = ctx.edit ? tagFirst(lib.patterns[b.head], `data-eb="${id}" data-k="${b.k}"`) : lib.patterns[b.head];
  return head + body + lib.patterns[b.foot] + b.tail;
}

function renderBlocks(c: Container, ctx: Ctx, id: string): string {
  const kinds = c.blocks.map((b) => b.k);
  const parts = c.blocks.map((b, i) => {
    const bid = `${id}.${i}`;
    if (isContainer(b)) return renderBlocks(b, ctx, bid);
    if (isList(b)) return renderList(b, bid, ctx);
    if (b.k === "form") {
      // forms are not drawn in emails any more: an older form block shows as a button to the survey
      const btn = formButton(b as Leaf, c.k, ctx.lib);
      if (!btn) return "";
      const h = fill(pat(ctx.lib, btn.p), btn.v);
      return ctx.edit ? tagFirst(h, `data-eb="${bid}" data-k="form"`) : h;
    }
    let p = pat(ctx.lib, b.p);
    const m = margin(b.k, c.k, kinds[i - 1], kinds[i + 1]);
    if (m !== null) p = p.replace(/style="margin:[^;]*;/, `style="margin:${m};`);
    if (b.k === "image" && !(b.v[0] || "").trim()) p = p.replace(/<a [^>]*>(<img[^>]*>)<\/a>/, "$1");
    let h = fillEdit(p, b.v, KINDS[b.k]?.fields, bid, ctx);
    if (b.size && SIZABLE.has(b.k)) h = sizeImg(h, b.size);
    return ctx.edit ? tagFirst(h, `data-eb="${bid}" data-k="${b.k}"`) : h;
  });
  const shell = pat(ctx.lib, c.shell).replace("⟦inner⟧", parts.join("\n"));
  if (!ctx.edit) return shell;
  // a top-level section id has no dot; containers inside sections (tiles) are blocks
  return id.includes(".") ? tagFirst(shell, `data-eb="${id}" data-k="${c.k}"`) : tagFirst(shell, `data-es="${id}" data-k="${c.k}"`);
}

/* ----- head features: CSS a block needs when it is moved into a template whose head lacks it ----- */
const FEATURES: { cls: string; base?: string; mobile?: string; dark?: string; ogs?: string }[] = [
  { cls: "list-dot", dark: ".list-dot { background-color: #2C4EF5 !important; background-image: linear-gradient(#2C4EF5,#2C4EF5) !important; }", ogs: "[data-ogsb] .list-dot { background-color: #2C4EF5 !important; background-image: linear-gradient(#2C4EF5,#2C4EF5) !important; }" },
  { cls: "dm-rule", dark: ".dm-rule  { border-top-color: #1C2234 !important; }", ogs: "[data-ogsc] .dm-rule  { border-top-color: #1C2234 !important; }" },
  { cls: "dm-link", dark: ".dm-link  { color: #FFFFFF !important; }", ogs: "[data-ogsc] .dm-link  { color: #FFFFFF !important; }" },
  { cls: "dm-tile", dark: ".dm-tile   { background-color: #0E1428 !important; border-color: #1C2234 !important; }", ogs: "[data-ogsb] .dm-tile   { background-color: #0E1428 !important; border-color: #1C2234 !important; }" },
  { cls: "dm-accent", dark: ".dm-accent { color: #FF6A3D !important; }", ogs: "[data-ogsc] .dm-accent { color: #FF6A3D !important; }" },
  { cls: "logo-chip", dark: ".logo-chip { background-color: transparent !important; background-image: none !important; }", ogs: "[data-ogsb] .logo-chip { background-color: transparent !important; background-image: none !important; }" },
  { cls: "spk-link", base: ".spk-link { transition: opacity .2s ease; }\n  .spk-link:hover    { opacity: .85 !important; }" },
  { cls: "nl-title", base: ".nl-title:hover    { color: #D2461B !important; }" },
  { cls: "evt-col", mobile: ".evt-col   { padding: 16px 20px !important; height: auto !important; }" },
  { cls: "stack", mobile: ".stack     { display: block !important; width: 100% !important; max-width: 100% !important; }" },
  { cls: "tmark", mobile: ".tmark     { display: none !important; }" },
  { cls: "evt-gap", mobile: ".evt-gap   { padding: 1px 0 0 0 !important; }" },
  { cls: "nl-feature", mobile: ".nl-feature { font-size: 22px !important; line-height: 30px !important; }" },
  { cls: "nl-item", mobile: ".nl-item    { padding-top: 24px !important; padding-bottom: 24px !important; }" },
  { cls: "nl-gap", mobile: ".nl-gap     { height: 40px !important; }" },
  { cls: "nl-tile", mobile: ".nl-tile    { padding: 28px 24px !important; }" },
  { cls: "sec-gap", mobile: ".sec-gap   { height: 32px !important; }" },
  ...FORM_FEATURES,
];

/** Adds (in its own <style> block before </head>) only the rules the body uses and the head lacks. */
export function headFix(head: string, body: string): string {
  const need = FEATURES.filter(
    (f) => new RegExp(`class="[^"]*\\b${f.cls}\\b`).test(body) && !new RegExp(`\\.${f.cls}[\\s,{:]`).test(head),
  );
  if (!need.length || !head.includes("</head>")) return head;
  const pick = (k: "base" | "mobile" | "dark" | "ogs") => need.map((f) => f[k]).filter(Boolean) as string[];
  const lines: string[] = [];
  pick("base").forEach((x) => lines.push("  " + x));
  if (pick("mobile").length) lines.push("  @media only screen and (max-width: 620px) {", ...pick("mobile").map((x) => "    " + x), "  }");
  if (pick("dark").length) lines.push("  @media (prefers-color-scheme: dark) {", ...pick("dark").map((x) => "    " + x), "  }");
  pick("ogs").forEach((x) => lines.push("  " + x));
  const css = `<style type="text/css">\n  /* added by the Email Builder for blocks moved from other templates */\n${lines.join("\n")}\n</style>\n`;
  const i = head.lastIndexOf("</head>");
  return head.slice(0, i) + css + head.slice(i);
}

const EDIT_CF_CSS = `<style>
  [data-cf][contenteditable]{outline:none;cursor:text;border-radius:3px;transition:box-shadow .12s}
  [data-cf][contenteditable]:hover{box-shadow:0 0 0 1px rgba(18,183,106,.6)}
  [data-cf][contenteditable]:focus{box-shadow:0 0 0 2px #12B76A;background:rgba(18,183,106,.06)}
</style>`;
/** Editor-only CSS inside the canvas. */
const EDIT_CSS = `<style>
  [data-ef]{outline:none;cursor:text;border-radius:3px;transition:box-shadow .12s}
  [data-ef]:hover{box-shadow:0 0 0 1px rgba(232,84,43,.55)}
  [data-ef]:focus{box-shadow:0 0 0 2px #e8542b;background:rgba(232,84,43,.06)}
  [data-ef]:empty:before{content:"Type here";opacity:.45}
  a, img { cursor: pointer; }
  [data-eb]{transition:opacity .15s}
  .eb-dragging{opacity:.35}
</style>`;

export function render(doc: Doc, lib: Lib, opts: { edit?: boolean; unlocked?: boolean } = {}): string {
  const ctx: Ctx = { lib, edit: !!opts.edit };
  const body = doc.sections.map((s, i) => renderBlocks(s, ctx, String(i)) + "\n").join("");
  let head = headFix(fill(pat(lib, doc.prefix), doc.preheader), body);
  // the head's notes comment names the placeholders; Pardot checks merge fields inside comments too
  ["{{company_name}}", "{{company_legal_name}}", "{{company_address}}"].forEach((tag) => (head = head.split(tag).join(tag.slice(2, -2))));
  head = headWith(head, doc.chrome, ctx.edit, !!opts.unlocked);
  if (ctx.edit) head = head.replace("</head>", EDIT_CSS + (opts.unlocked ? EDIT_CF_CSS : "") + "</head>");
  const foot = footerWith(footer(doc, lib, ctx.edit), doc.chrome, ctx.edit, !!opts.unlocked);
  // every link to wso2.com (content and template chrome) points to choreolabs.com, same path
  // brand orange is #FF4600: emails saved with the old #EB5628 render in the new colour too
  return rebrandHrefs(head + "\n" + body + foot).replace(/#EB5628/gi, "#FF4600");
}

/* ---------------- building / editing ---------------- */

export const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

/** Built-in template as an editable Doc (lists get their position patterns). */
export function fromTemplate(id: string, lib: Lib): Doc {
  const d = clone(lib.templates[id]);
  d.base = id;
  const walk = (c: Container) =>
    c.blocks.forEach((b) => {
      if (isContainer(b)) walk(b);
      else if (isList(b)) prepList(b, lib, id);
    });
  d.sections.forEach(walk);
  return d;
}

function prepList(b: List, lib: Lib, base: string) {
  const fam: Record<string, string> = {};
  b.items.forEach((it) => {
    if (it.pos && it.p && !fam[it.pos]) fam[it.pos] = it.p;
  });
  // fill missing positions from other templates (same list kind), preferring the base
  const order = [base, ...Object.keys(lib.templates).filter((t) => t !== base)];
  for (const pos of ["first", "middle", "last", "only"]) {
    if (fam[pos]) continue;
    for (const t of order) {
      const hit = findList(lib.templates[t], b.k)?.items.find((x) => x.pos === pos);
      if (hit?.p) {
        fam[pos] = hit.p;
        break;
      }
    }
  }
  b.fam = fam;
  b.items = b.items.map((it) => ({ v: it.v }));
}

function findList(d: Doc, k: string): List | undefined {
  let out: List | undefined;
  const walk = (c: Container) =>
    c.blocks.forEach((b) => {
      if (out) return;
      if (isContainer(b)) walk(b);
      else if (isList(b) && b.k === k) out = b;
    });
  d.sections.forEach(walk);
  return out;
}

/** A fresh block of kind `k` for section kind `section`, copied from the closest template. */
export function newBlock(k: string, section: string, base: string, lib: Lib): Block | null {
  if (k in EXTRA_DEFAULTS) {
    const p = k === "image" && section === "tile" ? "image:tile" : `${k}:x`;
    return { k, p, v: [...EXTRA_DEFAULTS[k]] };
  }
  const order = [base, ...Object.keys(lib.templates).filter((t) => t !== base)];
  for (const strictSection of [true, false]) {
    for (const t of order) {
      const found = findBlock(lib.templates[t], k, strictSection ? section : null);
      if (found) {
        const b = clone(found);
        if (isList(b)) {
          prepList(b, lib, t);
          b.items = b.items.slice(0, Math.min(b.items.length, 2));
        }
        if (isContainer(b)) return b;
        return b;
      }
    }
  }
  return null;
}

/** A whole section of kind `k` (with the closest template's sample blocks). */
export function newSection(k: string, base: string, lib: Lib): Container | null {
  const order = [base, ...Object.keys(lib.templates).filter((t) => t !== base)];
  for (const t of order) {
    const s = lib.templates[t].sections.find((x) => x.k === k);
    if (s) {
      const c = clone(s);
      const walk = (x: Container) =>
        x.blocks.forEach((b) => {
          if (isContainer(b)) walk(b);
          else if (isList(b)) prepList(b, lib, t);
        });
      walk(c);
      return c;
    }
  }
  return null;
}

/** An AI design (body rows) as an email: the generic template's head, top bar and footer around it. */
export function fromDesign(rows: string, lib: Lib, prev?: Doc): Doc {
  const g = fromTemplate("generic", lib);
  const d: Doc = { base: "generic", prefix: g.prefix, suffix: g.suffix, preheader: prev?.preheader?.length ? clone(prev.preheader) : clone(g.preheader), sections: [{ k: "custom", shell: "custom-shell:x", blocks: [{ k: "html", p: "html:x", v: [rows] }] }] };
  if (prev?.chrome) d.chrome = clone(prev.chrome);
  return d;
}
/** The body rows of an AI design ("" when the email isn't one). */
export const designOf = (d: Doc | null | undefined): string => {
  const s = d?.sections.find((x) => x.k === "custom");
  const b = s?.blocks.find((x) => x.k === "html") as Leaf | undefined;
  return b?.v[0] || "";
};

/** Path helpers: "2.0.3" = section 2, block 0 (a tile), block 3. */
export function getContainer(d: Doc, path: number[]): Container {
  // ids can be stale for a moment (template switch while hovering): never throw
  let c: any = d.sections[path[0]];
  for (const i of path.slice(1)) c = c?.blocks?.[i];
  return c;
}

function findBlock(d: Doc, k: string, section: string | null): Block | undefined {
  let out: Block | undefined;
  const walk = (c: Container) =>
    c.blocks.forEach((b) => {
      if (out) return;
      if (b.k === k && (!section || c.k === section)) out = b;
      else if (isContainer(b)) walk(b);
    });
  d.sections.forEach(walk);
  return out;
}

export function setField(b: Leaf | ListItem, f: FieldSpec, html: string) {
  b.v[f.slot] = html;
  f.mirror?.forEach((s) => (b.v[s] = f.key === "name" ? stripTags(html) : html));
}

/* ---------------- text ⇄ html (simple markup for the form and the AI) ----------------
   [text](https://link)  → a link in the design system's link style
   /bold/                → 600-weight span
   new line              → <br> (only where a block allows it)                      */

export const LINK = {
  default: (u: string, t: string) => `<a href="${u}" target="_blank" class="dm-link" style="color:#050A1C; text-decoration:underline; font-weight:600;">${t}</a>`,
  plain: (u: string, t: string) => `<a class="dm-link" href="${u}" target="_blank" style="color:#050A1C; font-weight:600; text-decoration:underline;">${t}</a>`,
  title: (u: string, t: string) => `<a href="${u}" target="_blank" class="dm-head nl-title" style="color:#050A1C; text-decoration:none;">${t}</a>`,
};
export const BOLD = (t: string) => `<span class="dm-head" style="font-weight:600; color:#050A1C;">${t}</span>`;

const ENT: Record<string, string> = { "&nbsp;": " ", "&rarr;": "→", "&rsquo;": "’", "&lsquo;": "‘", "&ldquo;": "“", "&rdquo;": "”", "&mdash;": "—", "&ndash;": "–", "&copy;": "©", "&hellip;": "…", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"' };

export function decodeEntities(s: string): string {
  return s.replace(/&[a-z]+;|&#\d+;/g, (e) => (e in ENT ? ENT[e] : e.startsWith("&#") ? String.fromCharCode(+e.slice(2, -1)) : e));
}
export function encodeText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/ /g, "&nbsp;").replace(/→/g, "&rarr;");
}
const stripTags = (s: string) => s.replace(/<[^>]+>/g, "");

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g, (_, u, t) => `[${t}](${u})`)
      .replace(/<span class="dm-head" style="font-weight:600; color:#050A1C;">(.*?)<\/span>/g, "/$1/")
      .replace(/<br>/g, "\n"),
  );
}

export function textToHtml(text: string, ctx: "default" | "plain" | "title" = "default"): string {
  // links first (their URLs must not be escaped twice or bolded)
  const parts: string[] = [];
  const re = /\[([^\]]+)\]\((\S+?)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    parts.push(inline(text.slice(last, m.index)));
    parts.push(LINK[ctx](m[2].replace(/&(?!amp;)/g, "&amp;").replace(/"/g, "&quot;"), inline(m[1])));
    last = re.lastIndex;
  }
  parts.push(inline(text.slice(last)));
  return parts.join("");
}
function inline(s: string): string {
  return encodeText(s)
    .replace(/(^|[\s(“"])\/([^/\s](?:[^/]*?[^/\s])?)\/(?=$|[\s.,;:!?)”"])/g, (_, a, t) => a + BOLD(t))
    .replace(/\n/g, "<br>");
}

/** True when the html can be edited as simple text without losing anything. */
export function textEditable(html: string, ctx: "default" | "plain" | "title" = "default"): boolean {
  const back = textToHtml(htmlToText(html), ctx);
  return decodeEntities(back) === decodeEntities(html);
}

/* ---------------- compact form (what the AI reads and writes) ---------------- */

export interface CBlock { id?: string; t: string; [field: string]: unknown }
export interface CSection { id?: string; kind: string; blocks: CBlock[] }
export interface Compact { base: string; preheader?: string; sections: CSection[]; company?: Company; chrome?: Chrome }

const ctxFor = (section: string, f: FieldSpec): "default" | "plain" | "title" =>
  f.kind === "title" ? "title" : section === "plain-letter" ? "plain" : "default";

function leafToC(b: Leaf | ListItem, specs: FieldSpec[], section: string): Record<string, string> {
  const o: Record<string, string> = {};
  specs.forEach((f) => (o[f.key] = f.kind === "url" ? decodeEntities(b.v[f.slot] ?? "") : htmlToText(b.v[f.slot] ?? "")));
  void section;
  return o;
}

function blockToC(b: Block, section: string): CBlock {
  const id = b.id ? { id: b.id } : {};
  if (isContainer(b)) return { ...id, t: b.k, blocks: b.blocks.map((x) => blockToC(x, b.k)) };
  const spec = KINDS[b.k];
  if (isList(b)) return { ...id, t: b.k, items: b.items.map((it) => leafToC(it, spec?.item || [], section)) };
  if (b.k === "html") return { ...id, t: "html", html: (b as Leaf).v[0] || "" };
  if (b.k === "form") return { ...id, t: "form", ...(formOf(b) || {}) };
  if (!spec || !spec.fields.length) return { ...id, t: b.k };
  return { ...id, t: b.k, ...leafToC(b, spec.fields, section), ...((b as Leaf).size ? { size: (b as Leaf).size } : {}) };
}

/**
 * Give every section ("s1", "s2", …) and block ("b1", …) an id, in place, and a new one
 * to a copy whose id is already taken (a duplicated block). Ids are what AI change
 * paths name ("sections/s2/blocks/b7/text"), so they stay with a section or block
 * while it is edited, moved or reordered; nothing renders them.
 */
export function ensureIds(doc: Doc): Doc {
  const seen = new Set<string>();
  let top = 0;
  const num = (id: string | undefined) => +(/^[sb](\d+)$/.exec(id || "")?.[1] || 0);
  const walk = (c: Container) =>
    c.blocks.forEach((b) => {
      top = Math.max(top, num(b.id));
      if (isContainer(b)) walk(b);
    });
  doc.sections.forEach((s) => {
    top = Math.max(top, num(s.id));
    walk(s);
  });
  const give = (x: { id?: string }, prefix: string) => {
    if (!x.id || seen.has(x.id)) x.id = `${prefix}${++top}`;
    seen.add(x.id);
  };
  const walkGive = (c: Container) =>
    c.blocks.forEach((b) => {
      give(b, "b");
      if (isContainer(b)) walkGive(b);
    });
  doc.sections.forEach((s) => {
    give(s, "s");
    walkGive(s);
  });
  return doc;
}

/** The email as the AI reads and writes it. Gives the doc its ids first (ensureIds), in place. */
export function toCompact(doc: Doc): Compact {
  ensureIds(doc);
  return {
    base: doc.base,
    ...(doc.preheader.length ? { preheader: htmlToText(doc.preheader[0]).trim() } : {}),
    sections: doc.sections.map((s) => ({ id: s.id, kind: s.k, blocks: s.blocks.map((b) => blockToC(b, s.k)) })),
    ...(doc.company && Object.values(doc.company).some((v) => (v || "").trim()) ? { company: doc.company } : {}),
    ...(doc.chrome && (doc.chrome.voHide || doc.chrome.voLabel != null || Object.keys(doc.chrome.foot || {}).length) ? { chrome: doc.chrome } : {}),
  };
}

function applyFields(target: Leaf | ListItem, prev: Leaf | ListItem | undefined, specs: FieldSpec[], data: Record<string, unknown>, section: string) {
  specs.forEach((f) => {
    const val = data[f.key];
    if (typeof val !== "string") return;
    const prevHtml = prev?.v[f.slot];
    const prevText = prevHtml !== undefined ? (f.kind === "url" ? decodeEntities(prevHtml) : htmlToText(prevHtml)) : undefined;
    if (prevHtml !== undefined && prevText === val) {
      setField(target, f, prevHtml);
      return;
    }
    const html = f.kind === "url" ? val.trim().replace(/&(?!amp;)/g, "&amp;").replace(/"/g, "&quot;") : textToHtml(val, ctxFor(section, f));
    setField(target, f, html);
  });
}

/**
 * Turn a compact email (from the AI, or a saved team template) back into a Doc.
 * Blocks that match the previous doc keep their exact patterns and untouched
 * values; new blocks are copied from the closest template.
 */
export function fromCompact(c: Compact, lib: Lib, prev?: Doc): Doc {
  const base = lib.templates[c.base] ? c.base : prev?.base || "generic";
  const start = prev && prev.base === base ? prev : fromTemplate(base, lib);
  const doc: Doc = { base, prefix: start.prefix, suffix: start.suffix, preheader: clone(start.preheader), sections: [] };
  const company = c.company && typeof c.company === "object" ? c.company : prev?.company;
  const chrome = prev ? prev.chrome : c.chrome && typeof c.chrome === "object" ? c.chrome : undefined; // the AI never changes the locked parts
  if (chrome) doc.chrome = clone(chrome);
  if (company) doc.company = { ...company };
  if (doc.preheader.length && typeof c.preheader === "string") {
    const old = htmlToText(start.preheader[0]).trim();
    if (old !== c.preheader) doc.preheader[0] = encodeText(c.preheader);
  }
  const used = new Set<number>();
  for (const cs of c.sections || []) {
    if (cs.kind === "custom") {
      // an AI design: rows of HTML, kept as written (sanitized when it was made)
      const prevCustom = start.sections.find((s) => s.k === "custom" && !!cs.id && s.id === cs.id);
      const sec = buildContainer("custom", prevCustom ?? { k: "custom", shell: "custom-shell:x", blocks: [] }, cs.blocks || [], lib, base);
      if (cs.id) sec.id = cs.id;
      doc.sections.push(sec);
      continue;
    }
    // the section with the same id first, else the next unused one of the same kind
    const byId = cs.id ? start.sections.findIndex((s, i) => s.id === cs.id && s.k === cs.kind && !used.has(i)) : -1;
    const si = byId >= 0 ? byId : start.sections.findIndex((s, i) => s.k === cs.kind && !used.has(i));
    let shellSrc: Container | undefined = si >= 0 ? start.sections[si] : undefined;
    if (si >= 0) used.add(si);
    if (!shellSrc) {
      for (const t of Object.keys(lib.templates)) {
        shellSrc = lib.templates[t].sections.find((s) => s.k === cs.kind);
        if (shellSrc) break;
      }
    }
    if (!shellSrc) continue;
    const sec = buildContainer(cs.kind, shellSrc, cs.blocks || [], lib, base);
    if (cs.id) sec.id = cs.id;
    doc.sections.push(sec);
  }
  return ensureIds(doc);
}

function buildContainer(kind: string, src: Container, cblocks: CBlock[], lib: Lib, base: string): Container {
  const out: Container = { k: kind, shell: src.shell, blocks: [] };
  const usedPrev = new Set<number>();
  cblocks.forEach((cb, idx) => {
    if (!cb || typeof cb.t !== "string") return;
    if (cb.t === "html") {
      if (typeof cb.html === "string" && cb.html.trim())
        out.blocks.push({ k: "html", p: "html:x", v: [cb.html], ...(typeof cb.id === "string" ? { id: cb.id } : {}) });
      return;
    }
    if (cb.t === "form") {
      // forms: field names, values, hidden inputs and the action are kept (from the attached email's [FORM n] or this block before)
      const pi = src.blocks[idx]?.k === "form" && !usedPrev.has(idx) ? idx : src.blocks.findIndex((b, i) => b.k === "form" && !usedPrev.has(i));
      if (pi >= 0) usedPrev.add(pi);
      const spec = normalizeForm(cb, pi >= 0 ? formOf(src.blocks[pi] as Leaf) || undefined : undefined);
      const btn = spec ? formButton(spec, kind, lib) : null; // a form becomes a button to the survey
      if (btn) out.blocks.push(typeof cb.id === "string" ? { ...btn, id: cb.id } : btn);
      return;
    }
    // previous block of the same kind: the same id first, then the same index, else the next unused one
    const byId = cb.id ? src.blocks.findIndex((b, i) => b.id === cb.id && b.k === cb.t && !usedPrev.has(i)) : -1;
    const pi =
      byId >= 0
        ? byId
        : src.blocks[idx]?.k === cb.t && !usedPrev.has(idx)
          ? idx
          : src.blocks.findIndex((b, i) => b.k === cb.t && !usedPrev.has(i));
    const prevB = pi >= 0 ? src.blocks[pi] : undefined;
    if (pi >= 0) usedPrev.add(pi);
    let b: Block | null = prevB ? clone(prevB) : newBlock(cb.t, kind, base, lib);
    if (!b) return;
    if (isContainer(b)) {
      b = buildContainer(b.k, prevB && isContainer(prevB) ? prevB : (b as Container), (cb.blocks as CBlock[]) || [], lib, base);
    } else if (isList(b)) {
      if (!b.fam) prepList(b, lib, base);
      const spec = KINDS[b.k]?.item || [];
      const prevItems = prevB && isList(prevB) ? prevB.items : [];
      const items = Array.isArray(cb.items) ? (cb.items as Record<string, unknown>[]) : [];
      const tmpl = b.items[0]?.v || [];
      b.items = items.map((ci, i) => {
        const pv = prevItems[i];
        const it: ListItem = { v: clone(pv ? pv.v : tmpl) };
        applyFields(it, pv, spec, ci || {}, kind);
        return it;
      });
      if (!b.items.length) return;
    } else {
      const spec = KINDS[b.k];
      if (spec) applyFields(b, prevB as Leaf | undefined, spec.fields, cb, kind);
      if (SIZABLE.has(b.k)) {
        const sz = typeof cb.size === "number" ? cb.size : undefined;
        if (sz && sz >= 16 && sz <= 640) (b as Leaf).size = Math.round(sz);
        else if (cb.size === null || cb.size === 0) delete (b as Leaf).size;
      }
    }
    if (typeof cb.id === "string") b.id = cb.id;
    out.blocks.push(b);
  });
  return out;
}
