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

/* eslint-disable no-irregular-whitespace, no-misleading-character-class -- ported from the standalone email tool; kept close to the source (zero-width characters in the regexes are intended) */

// Ported from the standalone Choreo email tool (Choreo-email-builder @ cdf7d56).

/**
 * HTML email -> clean plain text, for Pardot's Text tab (what Mailchimp's
 * "HTML to text" tool did). Decodes entities, drops hidden preheader filler
 * and images, writes links as "text ( url )", keeps merge tags as they are.
 */
const BLOCK = new Set(["P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6", "TABLE", "TR", "UL", "OL", "LI", "BLOCKQUOTE", "HR", "SECTION", "ARTICLE"]);
const SKIP = new Set(["HEAD", "STYLE", "SCRIPT", "TITLE", "META", "LINK", "IMG", "SVG", "NOSCRIPT"]);
const INVISIBLE = /[ ﻿͏​-‍­]/g;

function hidden(el: Element): boolean {
  const s = (el.getAttribute("style") || "").replace(/\s+/g, "").toLowerCase();
  return s.includes("display:none") || s.includes("mso-hide:all") || el.hasAttribute("hidden");
}

export function htmlToPlainText(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  let out = "";
  const nl = (n = 1) => {
    out = out.replace(/[ \t]+$/, "");
    const have = (out.match(/\n*$/) || [""])[0].length;
    if (out && have < n) out += "\n".repeat(n - have);
  };
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      out += (node.nodeValue || "").replace(INVISIBLE, "").replace(/\s+/g, " ");
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (SKIP.has(el.tagName.toUpperCase()) || hidden(el)) return;
    if (el.tagName === "BR") { out += "\n"; return; }
    const tag = el.tagName;
    const block = BLOCK.has(tag);
    const para = tag === "P" || /^H[1-6]$/.test(tag) || tag === "TABLE" || tag === "UL" || tag === "OL" || tag === "HR";
    if (tag === "HR") { nl(2); out += "----------"; nl(2); return; }
    if (block) nl(para ? 2 : 1);
    if (tag === "TD" || tag === "TH") nl(1);
    if (tag === "LI") out += "- ";
    if (tag === "A") {
      const href = (el.getAttribute("href") || "").trim();
      const start = out.length;
      el.childNodes.forEach(walk);
      const label = out.slice(start).trim();
      if (href && !href.startsWith("#") && !/^(tel|sms):/i.test(href) && label && href !== label && href.replace(/^mailto:/i, "") !== label) {
        out = out.replace(/\s+$/, "") + " ( " + href.replace(/^mailto:/i, "") + " )";
      }
      return;
    }
    el.childNodes.forEach(walk);
    if (block) nl(para ? 2 : 1);
  };
  walk(doc.body || doc.documentElement);
  return (
    out
      .split("\n")
      .map((l) => l.replace(/[ \t ]+/g, " ").trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim() + "\n"
  );
}
