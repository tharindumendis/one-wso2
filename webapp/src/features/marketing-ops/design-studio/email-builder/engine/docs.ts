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

/* eslint-disable no-irregular-whitespace -- ported from the standalone email tool; kept close to the source (zero-width characters in the regexes are intended) */

// Ported from the standalone Choreo email tool (Choreo-email-builder @ cdf7d56).

/**
 * Source documents for a new email — read in the browser (code, no AI), reduced to the same
 * outline format as extract.ts: "# " heading, "- " list item, [text](url) links, /bold/,
 * [IMAGE] lines. PDF via pdf.js (loaded only when a PDF is opened), Word .docx via JSZip.
 */
import JSZip from "jszip";

const clean = (s: string) => s.replace(/ /g, " ").replace(/[ \t]+/g, " ").trim();
const MAX = 30_000;

/* ---------------- PDF ---------------- */

export async function pdfToOutline(buf: ArrayBuffer): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf) }).promise;
  const out: string[] = [];
  const title = (await doc.getMetadata().catch(() => null))?.info as { Title?: string } | undefined;
  if (title?.Title) out.push(`SUBJECT: ${clean(title.Title)}`);
  const pages = Math.min(doc.numPages, 40);
  for (let p = 1; p <= pages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    // group text items into lines by their baseline
    type Line = { y: number; x: number; size: number; text: string };
    const lines: Line[] = [];
    for (const it of tc.items as { str: string; transform: number[]; height: number; hasEOL?: boolean }[]) {
      if (!("str" in it)) continue;
      const y = Math.round(it.transform[5]);
      const size = Math.abs(it.transform[3]) || it.height || 10;
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.y - y) <= Math.max(2, size * 0.3)) {
        last.text += (last.text.endsWith(" ") || it.str.startsWith(" ") ? "" : " ") + it.str;
        last.size = Math.max(last.size, size);
      } else lines.push({ y, x: it.transform[4], size, text: it.str });
    }
    const sizes = lines.filter((l) => clean(l.text)).map((l) => l.size).sort((a, b) => a - b);
    const body = sizes[Math.floor(sizes.length / 2)] || 10;
    // the text's left margin: indented short lines are list items (bullets are often drawn, not text)
    const xs = lines.filter((l) => clean(l.text)).map((l) => Math.round(l.x)).sort((a, b) => a - b);
    const margin = xs[0] ?? 0;
    // join wrapped lines into paragraphs; big text = heading; bullets = list items
    let para = "";
    let prev: Line | null = null;
    const flush = () => {
      if (clean(para)) out.push(clean(para));
      para = "";
    };
    for (const l of lines) {
      const t = clean(l.text);
      if (!t) {
        flush();
        prev = null;
        continue;
      }
      const gap = prev ? prev.y - l.y : 0;
      if (l.size >= body * 1.3 && t.length < 140) {
        flush();
        out.push(`# ${t}`);
      } else if (/^([•●▪◦·‣\-–*]|\d{1,2}[.)])\s+/.test(t)) {
        flush();
        out.push(`- ${t.replace(/^([•●▪◦·‣\-–*]|\d{1,2}[.)])\s+/, "")}`);
      } else if (l.x > margin + 12 && t.length < 160 && l.size < body * 1.3) {
        flush();
        out.push(`- ${t}`);
      } else if (prev && gap > l.size * 1.9) {
        flush();
        para = t;
      } else para += (para ? " " : "") + t;
      prev = l;
    }
    flush();
    // links on the page (pdf.js gives their URLs as annotations)
    const ann = await page.getAnnotations().catch(() => []);
    const urls = Array.from(new Set((ann as { subtype?: string; url?: string }[]).filter((a) => a.subtype === "Link" && a.url).map((a) => a.url!)));
    urls.forEach((u) => out.push(`[LINK] ${u}`));
    if (out.join("\n").length > MAX) break;
  }
  if (doc.numPages > pages) out.push(`(… ${doc.numPages - pages} more pages not read)`);
  return dedupe(out).join("\n").slice(0, MAX);
}

/* ---------------- Word (.docx) ---------------- */

export async function docxToOutline(buf: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) throw new Error("This doesn't look like a Word document.");
  const relsXml = (await zip.file("word/_rels/document.xml.rels")?.async("string")) || "";
  const rels: Record<string, string> = {};
  relsXml.replace(/<Relationship [^>]*Id="([^"]+)"[^>]*Target="([^"]+)"[^>]*TargetMode="External"/g, (_m, id, t) => ((rels[id] = t), ""));
  relsXml.replace(/<Relationship [^>]*TargetMode="External"[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/g, (_m, id, t) => ((rels[id] = t), ""));
  const core = (await zip.file("docProps/core.xml")?.async("string")) || "";
  const title = core.match(/<dc:title>([^<]*)<\/dc:title>/)?.[1];
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const out: string[] = [];
  if (title) out.push(`SUBJECT: ${clean(title)}`);
  const runText = (r: Element) => {
    let t = "";
    r.childNodes.forEach((n) => {
      const e = n as Element;
      if (e.localName === "t") t += e.textContent || "";
      else if (e.localName === "tab") t += " ";
      else if (e.localName === "br") t += "\n";
    });
    const bold = r.getElementsByTagNameNS(W, "b").length > 0 && r.getElementsByTagNameNS(W, "b")[0].getAttributeNS(W, "val") !== "0";
    return bold && clean(t) ? `/${clean(t)}/` : t;
  };
  const paraText = (p: Element) => {
    let t = "";
    p.childNodes.forEach((n) => {
      const e = n as Element;
      if (e.localName === "r") t += runText(e);
      else if (e.localName === "hyperlink") {
        const id = e.getAttributeNS(R, "id");
        const inner = Array.from(e.getElementsByTagNameNS(W, "r")).map(runText).join("").replace(/^\/|\/$/g, "");
        t += id && rels[id] ? `[${clean(inner)}](${rels[id]})` : inner;
      }
    });
    return t;
  };
  const body = doc.getElementsByTagNameNS(W, "body")[0];
  const walk = (el: Element) => {
    Array.from(el.children).forEach((c) => {
      if (c.localName === "p") {
        const t = clean(paraText(c).replace(/\s*\n\s*/g, "\n"));
        if (!t) return;
        const style = c.getElementsByTagNameNS(W, "pStyle")[0]?.getAttributeNS(W, "val") || "";
        const list = c.getElementsByTagNameNS(W, "numPr").length > 0 || /List/i.test(style);
        if (/^(Title|Heading[1-3]|Subtitle)$/i.test(style)) out.push(`# ${t.replace(/^\/|\/$/g, "")}`);
        else if (list) out.push(`- ${t}`);
        else out.push(t);
      } else if (c.localName === "tbl") {
        Array.from(c.getElementsByTagNameNS(W, "tr")).forEach((tr) => {
          const cells = Array.from(tr.getElementsByTagNameNS(W, "tc")).map((tc) =>
            clean(Array.from(tc.getElementsByTagNameNS(W, "p")).map(paraText).join(" ")),
          );
          if (cells.some(Boolean)) out.push(cells.join(" | "));
        });
      } else if (c.localName === "sdt" || c.localName === "sdtContent") walk(c);
    });
  };
  if (body) walk(body);
  return dedupe(out).join("\n").slice(0, MAX);
}

function dedupe(lines: string[]): string[] {
  const seen = new Set<string>();
  return lines.filter((l) => {
    const k = l.toLowerCase();
    if (seen.has(k) && !/^- /.test(l)) return false;
    seen.add(k);
    return true;
  });
}

/** base64 → ArrayBuffer (for files fetched by the server from a link). */
export function b64ToBuf(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u.buffer;
}
