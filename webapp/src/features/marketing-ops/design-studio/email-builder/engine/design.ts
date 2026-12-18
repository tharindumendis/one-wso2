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

// Ported from the standalone Choreo email tool (Choreo-email-builder @ cdf7d56).

/**
 * Email Builder — "AI design" tab: checks and repairs the body rows Claude writes, in code, before they reach the
 * editor, so every design stays on-brand and email-client safe whatever the model wrote:
 *  - only table rows (<tr>) at the top; anything else is wrapped in a white card row
 *  - no scripts, styles, forms, iframes, media, SVG, event handlers or javascript: links
 *  - no flex / grid / float / position; no CSS background images (the bgcolor fallback stays)
 *  - every table role="presentation" border=0 cellpadding=0 cellspacing=0; nothing wider than 640px
 *  - images: https only (data: / local → placeholder), width attribute, alt, display:block; height:auto; max-width
 *  - links open in a new tab; wso2.com → choreolabs.com; WSO2 → Choreo Labs in the text
 *  - colours snapped to the brand palette (every colour used by the templates); every font is the Sora stack
 * Returns the cleaned rows and a list of what was fixed (shown under the reply).
 */
import { rebrandText, rebrandUrl } from "./rebrand";
import type { Lib } from "./engine";

export const SORA = "'Sora',system-ui,-apple-system,'Segoe UI',Arial,sans-serif";
const PLACEHOLDER = "https://placehold.co/1088x560/EEF0F3/5B6275/png?text=Your+image";
const BAD_TAGS = "script,style,link,meta,base,form,input,button,select,textarea,iframe,frame,frameset,object,embed,video,audio,source,track,svg,canvas,math,noscript,template,html,head,body";

let PALETTE: [number, number, number, string][] | null = null;
/** The brand palette = every hex colour the built-in templates use. */
function palette(lib: Lib): [number, number, number, string][] {
  if (PALETTE) return PALETTE;
  const set = new Set<string>();
  Object.values(lib.patterns).forEach((p) => (p.match(/#[0-9a-fA-F]{6}\b/g) || []).forEach((c) => set.add(c.toUpperCase())));
  ["#050A1C", "#FF4600", "#FF6A3D", "#D2461B", "#FFFFFF", "#000000", "#F4F6FA", "#EEF0F3", "#E6E8ED", "#DDE0E6", "#3F465C", "#5B6275", "#8D93A5", "#AEB6C6", "#1C2234", "#2C4EF5"].forEach((c) => set.add(c));
  PALETTE = [...set].map((h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16), h]);
  return PALETTE;
}
function toHex(c: string): string | null {
  c = c.trim().toLowerCase();
  if (c === "white") return "#FFFFFF";
  if (c === "black") return "#000000";
  let m = /^#([0-9a-f]{3})$/.exec(c);
  if (m) return "#" + m[1].split("").map((x) => x + x).join("").toUpperCase();
  m = /^#([0-9a-f]{6})$/.exec(c);
  if (m) return "#" + m[1].toUpperCase();
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(c);
  if (m) return "#" + [m[1], m[2], m[3]].map((x) => Math.min(255, +x).toString(16).padStart(2, "0")).join("").toUpperCase();
  return null;
}
function snap(c: string, lib: Lib, fixes: Set<string>): string {
  const h = toHex(c);
  if (!h) return c;
  const P = palette(lib);
  if (P.some((p) => p[3] === h)) return h === c.toUpperCase() ? c : h;
  const r = parseInt(h.slice(1, 3), 16), g = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
  let best = P[0], bd = Infinity;
  for (const p of P) {
    const d = 2 * (p[0] - r) ** 2 + 4 * (p[1] - g) ** 2 + 3 * (p[2] - b) ** 2;
    if (d < bd) {
      bd = d;
      best = p;
    }
  }
  fixes.add("colours outside the brand palette were set to the nearest brand colour");
  return best[3];
}

const COLOR_PROPS = /^(color|background-color|background|border|border-top|border-right|border-bottom|border-left|border-color|border-top-color|border-bottom-color|-webkit-text-fill-color|outline)$/;

function fixStyle(st: string, tag: string, lib: Lib, fixes: Set<string>): string {
  const out: string[] = [];
  st.split(";").forEach((decl) => {
    const i = decl.indexOf(":");
    if (i < 0) return;
    const prop = decl.slice(0, i).trim().toLowerCase();
    let val = decl.slice(i + 1).trim();
    if (!prop || !val) return;
    if (/^(position|float|z-index|transform|animation|transition-property|filter|backdrop-filter|columns|column-count|flex.*|grid.*|align-items|justify-content|gap|order)$/.test(prop)) {
      fixes.add("layout CSS email clients don't support (flex, grid, float, position) was removed");
      return;
    }
    if (prop === "display" && /flex|grid/.test(val)) {
      val = tag === "DIV" ? "block" : "block";
      fixes.add("layout CSS email clients don't support (flex, grid, float, position) was removed");
    }
    if ((prop === "background" || prop === "background-image") && /url\(/i.test(val)) {
      fixes.add("CSS background images were removed (most email clients drop them); the background colour stays");
      return;
    }
    if (prop === "font-family" && !/sora/i.test(val) && tag !== "IMG") {
      val = SORA;
      fixes.add("fonts were set to the brand font (Sora)");
    }
    if (prop === "font-family" && /sora/i.test(val) && !/arial|sans-serif/i.test(val)) val = SORA;
    if (COLOR_PROPS.test(prop) || prop === "background-image") val = val.replace(/#[0-9a-fA-F]{3,6}\b|rgba?\([^)]*\)|\b(white|black)\b/g, (c) => snap(c, lib, fixes));
    if ((prop === "width" || prop === "max-width" || prop === "min-width") && /^(\d+)px$/.test(val) && +val.slice(0, -2) > 640) {
      val = prop === "width" ? "100%" : "640px";
      fixes.add("elements wider than 640px were made fluid");
    }
    out.push(`${prop}:${val}`);
  });
  return out.join("; ") + (out.length ? ";" : "");
}

/** Clean Claude's body rows. */
export function sanitizeDesign(raw: string, lib: Lib): { rows: string; fixes: string[] } {
  const fixes = new Set<string>();
  let src = String(raw || "").trim();
  // drop anything outside the rows the model may have added (a full document, the outer container)
  const bodyM = /<body[^>]*>([\s\S]*)<\/body>/i.exec(src);
  if (bodyM) {
    src = bodyM[1];
    fixes.add("the head / body wrapper was removed (code adds the brand's own)");
  }
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body><table id="__rows"><tbody>${src}</tbody></table></body></html>`, "text/html");
  const tb = doc.querySelector("#__rows > tbody") as HTMLTableSectionElement;
  // the HTML parser moves stray non-row content in front of the table: put it into a card row
  const stray = Array.from(doc.body.childNodes).filter((n) => n !== tb.parentElement && (n.nodeType === 1 || (n.textContent || "").trim()));
  if (stray.length) {
    const tr = doc.createElement("tr");
    tr.innerHTML = `<td class="dm-card px" bgcolor="#FFFFFF" style="background-color:#FFFFFF; padding:48px 7.5% 48px; mso-padding-alt:48px 48px 48px 48px;"></td>`;
    stray.forEach((n) => tr.firstElementChild!.appendChild(n));
    tb.insertBefore(tr, tb.firstChild);
    fixes.add("content outside table rows was put into a white card row");
  }
  tb.querySelectorAll(BAD_TAGS).forEach((e) => {
    fixes.add("scripts, styles, forms and media that emails can't use were removed");
    e.remove();
  });
  tb.querySelectorAll("*").forEach((el) => {
    const e = el as HTMLElement;
    const tag = e.tagName;
    [...e.attributes].forEach((a) => {
      const n = a.name.toLowerCase();
      if (n.startsWith("on") || n === "srcset" || n === "contenteditable" || n.startsWith("data-e") || n === "data-cf") e.removeAttribute(a.name);
      if ((n === "href" || n === "src") && /^\s*(javascript|vbscript|file):/i.test(a.value)) {
        e.removeAttribute(a.name);
        fixes.add("unsafe links were removed");
      }
    });
    const st = e.getAttribute("style");
    if (st) e.setAttribute("style", fixStyle(st, tag, lib, fixes));
    ["bgcolor", "color"].forEach((a) => {
      const v = e.getAttribute(a);
      if (v) e.setAttribute(a, snap(v, lib, fixes));
    });
    if (tag === "TABLE") {
      if (!e.getAttribute("role")) e.setAttribute("role", "presentation");
      ["border", "cellpadding", "cellspacing"].forEach((a) => e.getAttribute(a) == null && e.setAttribute(a, "0"));
      const w = e.getAttribute("width");
      if (w && /^\d+$/.test(w) && +w > 640) {
        e.setAttribute("width", "100%");
        fixes.add("elements wider than 640px were made fluid");
      }
    }
    if (tag === "TD" || tag === "TH") {
      const w = e.getAttribute("width");
      if (w && /^\d+$/.test(w) && +w > 640) e.setAttribute("width", "100%");
    }
    // every text element carries the brand font (Outlook and Gmail don't inherit it reliably)
    if (/^(TD|TH|P|A|SPAN|H1|H2|H3|H4|H5|H6|LI|DIV)$/.test(tag) && (e.textContent || "").trim() && !/font-family\s*:/.test(e.getAttribute("style") || "")) {
      const st0 = (e.getAttribute("style") || "").trim();
      e.setAttribute("style", (st0 ? st0.replace(/;?$/, ";") + " " : "") + `font-family:${SORA};`);
    }
    if (tag === "A") {
      const st1 = e.getAttribute("style") || "";
      if (!/(^|;)\s*color\s*:/.test(st1) && !e.querySelector("img,table")) {
        // an unstyled link gets the brand link style
        e.setAttribute("style", st1.replace(/;?\s*$/, st1.trim() ? "; " : "") + "color:#050A1C; text-decoration:underline; font-weight:600;");
        if (!/\bdm-link\b/.test(e.getAttribute("class") || "")) e.setAttribute("class", ((e.getAttribute("class") || "") + " dm-link").trim());
      }
      e.setAttribute("target", "_blank");
      const h = e.getAttribute("href");
      if (h) e.setAttribute("href", rebrandUrl(h));
    }
    if (tag === "IMG") {
      let src = e.getAttribute("src") || "";
      if (!/^https:\/\//i.test(src) && !/^\{\{/.test(src)) {
        src = PLACEHOLDER;
        e.setAttribute("src", src);
        fixes.add("images that aren't on the web (https) were replaced by placeholders — put your image URLs in");
      }
      let w = parseInt(e.getAttribute("width") || "", 10);
      const sw = /(?:^|;)\s*(?:max-)?width\s*:\s*(\d+)px/.exec(e.getAttribute("style") || "");
      if (!(w > 0)) {
        w = sw ? +sw[1] : 544;
        e.setAttribute("width", String(Math.min(w, 640)));
      }
      if (w > 640) e.setAttribute("width", "640");
      if (e.getAttribute("alt") == null) {
        e.setAttribute("alt", "");
        fixes.add("images got alt text attributes");
      }
      let s = e.getAttribute("style") || "";
      if (!/display\s*:/.test(s)) s += (s && !s.trim().endsWith(";") ? ";" : "") + " display:block;";
      if (!/height\s*:/.test(s)) s += " height:auto;";
      if (!/border\s*:/.test(s)) s += " border:0;";
      if (!/max-width\s*:/.test(s)) s += ` max-width:${Math.min(w, 640)}px;`;
      if (!/(^|;|\s)width\s*:/.test(s)) s += " width:100%;";
      e.setAttribute("style", s.trim());
    }
  });
  // text: WSO2 → Choreo Labs (product names per the naming guide), outside URLs and merge tags
  const walker = doc.createTreeWalker(tb, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = n.textContent || "";
    if (/WSO2/.test(t)) {
      const r = rebrandText(t);
      if (r !== t) {
        n.textContent = r;
        fixes.add("WSO2 was changed to Choreo Labs");
      }
    }
  }
  // the top level must be rows
  const rows = Array.from(tb.children).filter((c) => c.tagName === "TR");
  if (!rows.length) return { rows: "", fixes: [...fixes] };
  const html = tb.innerHTML
    .replace(/<tbody>|<\/tbody>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { rows: html, fixes: [...fixes] };
}

/** The ```html block of a reply (complete or still streaming). */
export function designBlock(full: string): string | null {
  const m = full.match(/```html\s*([\s\S]*?)(?:```|$)/);
  return m ? m[1] : null;
}
