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

// Email Builder: Choreo Labs email templates, edited like a page builder.
//  - Canvas (code, instant, free): type on the email, drag blocks, "+" to add
//    components and sections, click buttons, links and images to set URLs. The output
//    is always the templates' own HTML (responsive, dark mode, Outlook-safe).
//  - AI chat (shared Marketing Ops chat, four modes): Claude returns small JSON or
//    body rows; code builds the HTML and checks links and images.
//  - Team templates and header & footer pairs, stored in Marketing Ops.
// Ported from the standalone Choreo email tool's EmailBuilder.tsx.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  Checkbox,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  IconButton,
  InputBase,
  ListSubheader,
  MenuItem,
  Select,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@wso2/oxygen-ui";
import {
  Check,
  Copy,
  Download,
  Eye,
  Monitor,
  PanelTop,
  Paperclip,
  Pencil,
  Redo2,
  RotateCcw,
  Save,
  Smartphone,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "@wso2/oxygen-ui-icons-react";
import {
  AiChat,
  useAiChat,
  type BlockOutcome,
  type ChatAttachment,
  type ChatBlock,
  type ChatImage,
  type ChatMessage,
  type ChatModeDef,
} from "@components/ai-chat";
import { marketingOpsServiceUrls as urls } from "@config/apiConfig";
import { useMarketingOpsGate } from "../../api/useMarketingOpsGate";
import {
  emailBuilderError,
  useDeleteTemplate,
  useEmailTemplates,
  useFetchTemplate,
  useSaveTemplate,
  type EmailTemplateSummary,
} from "../../api/useEmailBuilder";
import { useEmailLibrary } from "../../api/useEmailLibrary";
import { EmailCanvas, type Change } from "./canvas/EmailCanvas";
import { HeaderFooterBar } from "./HeaderFooterBar";
import {
  clone,
  decodeEntities,
  designOf,
  encodeText,
  fromCompact,
  fromDesign,
  fromTemplate,
  htmlToText,
  render,
  toCompact,
  type Chrome,
  type Compact,
  type Doc,
  type Lib,
} from "./engine/engine";
import { emlToHtml, extractOutline } from "./engine/extract";
import { rebrandCompact, rebrandText, rebrandUrl } from "./engine/rebrand";
import { sanitizeDesign } from "./engine/design";
import { docxToOutline, pdfToOutline } from "./engine/docs";
import { htmlToPlainText } from "./engine/toText";

type Mode = "edit" | "designs" | "rebrand" | "design";
type Attached = { name: string; outline: string; raw: string; kind: "email" | "doc" };
type Suggestion = { title: string; why: string; doc: Doc; html: string; missing: string[]; saved?: string };

const ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,.html,.htm,.eml,.txt,.md,.pdf,.docx,text/html,text/plain,message/rfc822,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const MODES: ChatModeDef[] = [
  {
    id: "edit",
    label: "Edit",
    placeholder: "Ask for a change, or paste new copy…",
    hint: "Changes the email on the right. Undo is in the toolbar.",
    streamed: false,
    busyLabel: "Working on it…",
    intro: "Edit the email directly on the right: click text to type, drag blocks, use + to add components. Ask here for bigger changes.",
    starters: [
      "Put this copy into the template: ",
      "Make it a webinar invite with two speakers",
      "Shorten the letter and make it friendlier",
    ],
  },
  {
    id: "designs",
    label: "New designs",
    placeholder: "Describe the email, or attach an old one or a document…",
    hint: "2–3 layouts to pick from, built from Choreo Labs blocks.",
    streamed: false,
    busyLabel: "Designing 2–3 layouts…",
    starters: [
      "Revamp my old email in the new design",
      "Create an email from this PDF or Word document",
      "A product launch email with three feature highlights",
    ],
  },
  {
    id: "rebrand",
    label: "Rebrand",
    placeholder: "Message Claude… (attach an old email to rebrand it)",
    hint: "A Claude chat. Emails are built only from our templates.",
    streamed: true,
    starters: [
      "Rebrand my old email into our style",
      "Suggest a better layout for this email",
      "Turn this into a webinar invite with two speakers",
      "Make the copy shorter and punchier",
    ],
  },
  {
    id: "design",
    label: "AI design",
    placeholder: "Describe the email, paste copy, or attach a reference image…",
    hint: "Claude designs it; code keeps it on-brand and email-safe.",
    streamed: true,
    starters: [
      "A product launch email: hero, three feature cards, a quote and a CTA",
      "Recreate the layout of my reference image in our brand",
      "A monthly event roundup with a two-column agenda",
      "An onboarding email with three numbered steps and a help section",
    ],
  },
];

/** Read an image at most 1568px on its longer side (what Claude looks at), as JPEG base64. */
async function readRefImage(f: File): Promise<ChatImage & { name: string }> {
  const url = await new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => no(r.error);
    r.readAsDataURL(f);
  });
  const im = new Image();
  im.src = url;
  await im.decode();
  const k = Math.min(1, 1568 / Math.max(im.naturalWidth || 1, im.naturalHeight || 1));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round((im.naturalWidth || 800) * k));
  c.height = Math.max(1, Math.round((im.naturalHeight || 600) * k));
  const x = c.getContext("2d")!;
  x.fillStyle = "#FFFFFF";
  x.fillRect(0, 0, c.width, c.height);
  x.drawImage(im, 0, 0, c.width, c.height);
  const out = c.toDataURL("image/jpeg", 0.86);
  return { name: f.name || "image", url: out, media_type: "image/jpeg", data: out.split(",")[1] };
}

/** Saved templates that fit a request (code, no AI): words of the request in the name and description. */
const STOP = new Set(
  "the and for with that this from your our you are about into make create email new template want need please like some have will can".split(" "),
);
function matchTemplates(q: string, team: EmailTemplateSummary[], n = 3): EmailTemplateSummary[] {
  const words = Array.from(new Set(q.toLowerCase().match(/[a-z0-9][a-z0-9-]{2,}/g) || [])).filter((w) => !STOP.has(w));
  const recent = [...team].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  if (!words.length) return recent.slice(0, n);
  return recent
    .map((t) => {
      const name = t.name.toLowerCase();
      const desc = (t.description || "").toLowerCase();
      return { t, sc: words.reduce((s, w) => s + (name.includes(w) ? 3 : 0) + (desc.includes(w) ? 2 : 0), 0) };
    })
    .filter((x) => x.sc > 0)
    .sort((a, b) => b.sc - a.sc)
    .slice(0, n)
    .map((x) => x.t);
}

/** Links in the user's copy that didn't make it into the email (checked in code). */
function missingLinks(source: string, html: string): string[] {
  const found = (source.match(/https?:\/\/[^\s)\]>"'<|]+/g) || []).map((u) => u.replace(/[.,;:!?]+$/, ""));
  const have = decodeEntities(html);
  return Array.from(new Set(found)).filter(
    (u) =>
      !have.includes(u) &&
      !have.includes(rebrandUrl(u)) &&
      !/placehold\.co/.test(u) &&
      !/(cachefly|choreolabs\.com\/themes|logo|unsubscribe|facebook|twitter|linkedin\.com\/company|youtube)/i.test(u),
  );
}

/** An email (full or some sections) from a reply, merged onto the email it was asked about. */
/**
 * The email after Claude's change, or null when the reply changes nothing (an answer only).
 * The WSO2 → Choreo Labs safety net runs on what Claude wrote, never on the parts of the
 * current email it left alone (the templates' own sample copy still names WSO2 products).
 */
function compactFrom(j: Record<string, unknown>, before: Doc): Compact | null {
  if (j.email && typeof j.email === "object") return rebrandCompact(j.email as Compact);
  if (Array.isArray(j.sections)) return rebrandCompact(j as unknown as Compact);
  const c = toCompact(before);
  let changed = false;
  if (j.sections && typeof j.sections === "object") {
    Object.entries(j.sections as Record<string, unknown>).forEach(([k, v]) => {
      if (c.sections[+k] && v && typeof v === "object") {
        c.sections[+k] = rebrandCompact(v as Compact["sections"][number]);
        changed = true;
      }
    });
  }
  if (typeof j.preheader === "string") {
    c.preheader = rebrandText(j.preheader);
    changed = true;
  }
  return changed ? c : null;
}

/** False for an Edit reply that only answers (a note, no change to apply). */
function hasChange(block: ChatBlock): boolean {
  if (block.kind !== "email_patch") return true;
  const d = (block.data ?? {}) as Record<string, unknown>;
  return "email" in d || "sections" in d || "preheader" in d;
}

function fileNameOf(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + ".html";
}

export function EmailBuilderEditor() {
  const libQ = useEmailLibrary();
  const lib: Lib | null = libQ.data ?? null;
  const loadErr = libQ.error ? emailBuilderError(libQ.error) : "";
  const [current, setCurrent] = useState<{ kind: "builtin" | "team"; id: string }>({ kind: "builtin", id: "generic" });
  const [doc, setDoc] = useState<Doc | null>(null);
  // kept in step with `doc` by every setter below (change, replaceDoc, undo, redo)
  const docRef = useRef<Doc | null>(null);
  const [rev, setRev] = useState(0);
  const [docId, setDocId] = useState(0);
  const startDoc = useRef<Doc | null>(null);
  const hist = useRef<{ past: Doc[]; future: Doc[]; key?: string; at: number }>({ past: [], future: [], at: 0 });
  const [histN, setHistN] = useState({ past: 0, future: 0 });
  const [aiMode, setAiMode] = useState<Mode>("edit");
  const [draft, setDraft] = useState("");
  const [file, setFile] = useState<Attached | null>(null);
  const [refImgs, setRefImgs] = useState<(ChatImage & { name: string })[]>([]);
  const [original, setOriginal] = useState<{ name: string; html: string } | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [showSug, setShowSug] = useState(false);
  const [width, setWidth] = useState<"desktop" | "mobile">("desktop");
  const [view, setView] = useState<"edit" | "preview">("edit");
  const [copied, setCopied] = useState<"" | "html" | "text">("");
  const [saving, setSaving] = useState<{ name: string; description: string; update: boolean } | null>(null);
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
  const [pairOpen, setPairOpen] = useState(false);
  const [pairId, setPairId] = useState("");
  const [editingPair, setEditingPair] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const templates = useEmailTemplates();
  const team = useMemo(() => templates.data ?? [], [templates.data]);
  const fetchTemplate = useFetchTemplate();
  const saveTemplateM = useSaveTemplate();
  const deleteTemplateM = useDeleteTemplate();
  const { isAdmin } = useMarketingOpsGate(); // only admins save, update or delete team templates
  const chat = useAiChat({ url: urls.emailBuilderChat });

  const notify = useCallback((text: string, bad = false) => setNotice({ text, bad }), []);
  useEffect(() => {
    if (!notice || notice.bad) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  /* ----- document state with undo / redo ----- */
  const syncHist = () => setHistN({ past: hist.current.past.length, future: hist.current.future.length });
  const change: Change = useCallback((fn, opts = {}) => {
    const prev = docRef.current;
    if (!prev) return;
    const d = clone(prev);
    if (fn(d) === false) return;
    const h = hist.current;
    const now = Date.now();
    if (!(opts.key && h.key === opts.key && now - h.at < 2500)) {
      h.past.push(prev);
      if (h.past.length > 100) h.past.shift();
    }
    h.key = opts.key;
    h.at = now;
    h.future = [];
    docRef.current = d;
    setDoc(d);
    if (!opts.silent) setRev((r) => r + 1);
    syncHist();
  }, []);
  /** Replace the whole email (template switch: fresh history; AI result: undoable). */
  const replaceDoc = useCallback((d: Doc, fresh: boolean) => {
    if (fresh) {
      hist.current = { past: [], future: [], at: 0 };
      startDoc.current = clone(d);
      setDocId((n) => n + 1);
    } else if (docRef.current) {
      hist.current.past.push(docRef.current);
      hist.current.future = [];
      hist.current.key = undefined;
    }
    docRef.current = d;
    setDoc(d);
    setRev((r) => r + 1);
    syncHist();
  }, []);
  const undo = useCallback(() => {
    const h = hist.current;
    const p = h.past.pop();
    if (!p || !docRef.current) return;
    h.future.push(docRef.current);
    h.key = undefined;
    docRef.current = p;
    setDoc(p);
    setRev((r) => r + 1);
    syncHist();
  }, []);
  const redo = useCallback(() => {
    const h = hist.current;
    const n = h.future.pop();
    if (!n || !docRef.current) return;
    h.past.push(docRef.current);
    h.key = undefined;
    docRef.current = n;
    setDoc(n);
    setRev((r) => r + 1);
    syncHist();
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z" || t?.closest?.("input, textarea")) return;
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [undo, redo]);

  // the built-in library: the active version in Marketing Ops (~210 KB), read once per page
  useEffect(() => {
    // opens the first email once the library arrives (data from the server, once per page)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (lib && !docRef.current) replaceDoc(fromTemplate("generic", lib), true);
  }, [lib, replaceDoc]);
  /** the built-in templates' names and uses, by id, in dropdown order */
  const builtins = useMemo(() => lib?.info ?? [], [lib]);
  const infoOf = (id: string) => builtins.find((t) => t.id === id);

  const html = useMemo(() => (doc && lib ? render(doc, lib) : ""), [doc, lib]);

  /** Opening another email keeps the chosen header & footer pair on it. */
  const withPair = (d: Doc): Doc => {
    const c = docRef.current?.chrome;
    if (pairId && c) d.chrome = clone(c);
    return d;
  };

  const pick = async (kind: "builtin" | "team", id: string) => {
    if (!lib) return;
    let d: Doc;
    if (kind === "builtin") d = fromTemplate(id, lib);
    else {
      try {
        const t = await fetchTemplate(id);
        d = fromCompact(t.email, lib);
      } catch (e) {
        return notify(emailBuilderError(e), true);
      }
    }
    setCurrent({ kind, id });
    replaceDoc(withPair(d), true);
    setShowSug(false);
    setShowOriginal(false);
    setOriginal(null);
  };

  /* ----- attachments ----- */
  const onFiles = async (files: File[]) => {
    for (const f of files) {
      if (/^image\//.test(f.type)) {
        if (refImgs.length >= 4) {
          notify("Up to 4 reference images per message.", true);
          continue;
        }
        try {
          const im = await readRefImage(f);
          setRefImgs((l) => [...l, im].slice(0, 4));
          setAiMode("design");
        } catch {
          notify(`Couldn't read ${f.name || "that image"}.`, true);
        }
        continue;
      }
      if (f.size > 10_000_000) {
        notify("That file is too large (max 10 MB).", true);
        continue;
      }
      const isPdf = /\.pdf$/i.test(f.name) || f.type === "application/pdf";
      const isDocx = /\.docx$/i.test(f.name) || f.type.includes("wordprocessingml");
      if (isPdf || isDocx) {
        try {
          const buf = await f.arrayBuffer();
          const outline = isPdf ? await pdfToOutline(buf) : await docxToOutline(buf);
          if (!outline.replace(/^(SUBJECT|\[LINK\]).*$/gm, "").trim()) {
            notify(isPdf ? "No text found in that PDF (it may be scanned images)." : "No text found in that document.", true);
            continue;
          }
          setFile({ name: f.name, outline, raw: "", kind: "doc" });
          setAiMode((m) => (m === "rebrand" || m === "design" ? m : "designs"));
        } catch (e) {
          notify(`Couldn't read ${f.name} (${e instanceof Error ? e.message : String(e)}).`, true);
        }
        continue;
      }
      if (/\.doc$/i.test(f.name)) {
        notify("Old .doc files can't be read. Save it as .docx or PDF.", true);
        continue;
      }
      const text = await f.text();
      const outline = extractOutline(text);
      if (!outline.trim()) {
        notify("No content found in that file.", true);
        continue;
      }
      setFile({ name: f.name, outline, raw: text, kind: "email" });
      setAiMode((m) => (m === "rebrand" || m === "design" ? m : "designs"));
    }
    inputRef.current?.focus();
  };

  /** An attached email or document for the chat modes: its content and layout, extracted here.
   *  The server writes how Claude reads it. */
  const chatAttachment = (f: Attached | null, forDesign: boolean): ChatAttachment | undefined => {
    if (!f) return undefined;
    if (f.kind === "doc") return { name: f.name, kind: "document", text: f.outline };
    const raw = /^(From|Subject|Content-Type|MIME-Version|Received):/m.test(f.raw.slice(0, 2000)) ? emlToHtml(f.raw) : f.raw;
    const isHtml = /<(table|div|p|td|body)[\s>]/i.test(raw);
    if (isHtml && !forDesign) setOriginal({ name: f.name, html: raw });
    return { name: f.name, kind: "email", text: isHtml ? extractOutline(raw, { layout: true }) : raw.slice(0, 20000) };
  };
  /** An attached file's outline, as the one-shot modes send it. */
  const outlineAttachment = (f: Attached | null): ChatAttachment | undefined =>
    f && f.outline.trim() ? { name: f.name, kind: f.kind === "doc" ? "document" : "email", text: f.outline } : undefined;

  /* ----- applying Claude's results ----- */
  const applyEmail = (data: unknown, before: Doc, source: string, keepBase: boolean): BlockOutcome => {
    if (!lib) return {};
    const c = compactFrom(data as Record<string, unknown>, before);
    if (!c) return {};
    if (keepBase || !c.base || !lib.templates[c.base]) c.base = before.base;
    const next = fromCompact(c, lib, c.base === before.base ? before : undefined);
    if (!next.sections.length) return { checks: "The email in this reply had no sections. Ask again." };
    if (before.chrome && !next.chrome) next.chrome = clone(before.chrome);
    const h = render(next, lib);
    if (h === render(before, lib)) return { applied: false };
    if (next.base !== before.base) setCurrent({ kind: "builtin", id: next.base });
    replaceDoc(next, false);
    setShowSug(false);
    setShowOriginal(false);
    setView("edit");
    const missL = missingLinks(source, h);
    const imgs = Array.from(
      new Set((source.match(/^\[IMAGE\][^|]*\|\s*(\S+)/gm) || []).map((l) => l.replace(/^\[IMAGE\][^|]*\|\s*/, ""))),
    );
    const missI = imgs.filter((u) => !decodeEntities(h).includes(u) && !missL.includes(u));
    const checks = [missL.length ? `Links not in the email: ${missL.join(", ")}` : "", missI.length ? `Images not in the email: ${missI.join(", ")}` : ""]
      .filter(Boolean)
      .join("\n");
    return { applied: true, checks: checks || undefined };
  };

  const applyDesign = (rowsRaw: unknown, before: Doc): BlockOutcome => {
    if (!lib || typeof rowsRaw !== "string") return {};
    const { rows, fixes } = sanitizeDesign(rowsRaw, lib);
    if (!rows) return { checks: "I couldn't use the design from this reply. Ask me to try again." };
    const next = fromDesign(rows, lib, designOf(before) ? before : undefined);
    if (before.chrome && !next.chrome) next.chrome = clone(before.chrome);
    let applied = false;
    if (render(next, lib) !== render(before, lib)) {
      replaceDoc(next, false);
      setCurrent({ kind: "builtin", id: "generic" });
      setShowSug(false);
      setShowOriginal(false);
      applied = true;
    }
    return { applied, checks: fixes.length ? "Fixed in code:\n• " + fixes.join("\n• ") : undefined };
  };

  const applySuggestions = (data: unknown, source: string, query: string): BlockOutcome => {
    if (!lib) return {};
    const list = ((data as { suggestions?: { title: string; why: string; email: Compact }[] }).suggestions || []).slice(0, 3);
    const out: Suggestion[] = list
      .map((sg) => {
        const d = fromCompact(rebrandCompact(sg.email), lib);
        if (docRef.current?.chrome && pairId) d.chrome = clone(docRef.current.chrome);
        const h = render(d, lib);
        return { title: sg.title || infoOf(d.base)?.name || "Suggestion", why: sg.why, doc: d, html: h, missing: missingLinks(source, h) };
      })
      .filter((x) => x.doc.sections.length);
    if (!out.length) return { checks: "None of the designs could be used. Ask again." };
    setSuggestions(out);
    setShowSug(true);
    setShowOriginal(false);
    // the team's saved templates that fit the request are offered too
    matchTemplates(query, team, 2).forEach(async (t) => {
      try {
        const full = await fetchTemplate(t.id);
        const d = fromCompact(full.email, lib);
        setSuggestions((s) => [
          ...s,
          { title: `Saved: ${t.name}`, why: t.description || "One of your saved templates that fits this.", doc: d, html: render(d, lib), missing: [], saved: t.id },
        ]);
      } catch {
        // skip a template that can't be opened
      }
    });
    const miss = out.filter((o) => o.missing.length).length;
    return { applied: true, checks: miss ? `${miss} of them left out a link from your copy (marked on the card).` : undefined };
  };

  /** What a reply's block does, for the mode it came from. */
  const applyBlock = (mode: Mode, block: ChatBlock, before: Doc, source: string, query: string): BlockOutcome => {
    if (block.kind === "html_rows") return applyDesign(block.data, before);
    if (block.kind === "email_suggestions") return applySuggestions(block.data, source, query);
    return applyEmail(block.data, before, source, mode === "edit");
  };

  /** Things code can do without the AI. Returns true when handled. */
  const local = (text: string): boolean => {
    const t = text.trim().toLowerCase();
    const reply = (msg: string) => {
      chat.say("edit", text, { asUser: true });
      chat.say("edit", msg);
    };
    if (/^(undo|undo that|go back)$/.test(t)) {
      undo();
      reply("Undone.");
      return true;
    }
    if (/^redo$/.test(t)) {
      redo();
      reply("Redone.");
      return true;
    }
    if (t.length < 70 && /\btemplate\b|^(use|open|switch to|start with)\b/.test(t)) {
      const teamHit = team.find((x) => t.includes(x.name.toLowerCase()));
      if (teamHit) {
        void pick("team", teamHit.id);
        reply(`Opened "${teamHit.name}".`);
        return true;
      }
      const hit = builtins.find((ti) => t.includes(ti.name.toLowerCase()) || t.includes(ti.id));
      if (hit && /^(use|open|switch|start|change|load)\b/.test(t)) {
        void pick("builtin", hit.id);
        reply(`Opened the ${hit.name} template.`);
        return true;
      }
    }
    return false;
  };

  const onSend = (text: string): boolean => {
    const before = docRef.current;
    if (!before || !lib || chat.busy) return false;
    const f = file;
    const imgs = refImgs;
    if (!text && !f && !(aiMode === "design" && imgs.length)) return false;
    if (aiMode === "edit" && text && !f && local(text)) return true;
    setFile(null);
    setRefImgs([]);
    const earlier = chat
      .messages(aiMode)
      .filter((m) => m.role === "user")
      .map((m) => m.text + (m.ctx ?? ""))
      .join("\n");

    if (aiMode === "design") {
      const prompt = text || (imgs.length ? "Design an email like this reference, in our brand." : f ? "Design a new email from this." : "Design an email.");
      void chat.send(
        "design",
        { text: prompt, attachment: chatAttachment(f, true), images: imgs, context: { design: designOf(before) } },
        (b) => applyBlock("design", b, before, "", ""),
      );
      return true;
    }
    if (aiMode === "rebrand") {
      const attachment = chatAttachment(f, false);
      const prompt =
        text || (f?.kind === "doc" ? "Create an email from this document in our Choreo Labs templates." : "Rebrand this email into our Choreo Labs templates.");
      const source = `${earlier}\n${prompt}\n${attachment?.text ?? ""}`;
      void chat.send("rebrand", { text: prompt, attachment, context: { email: toCompact(before) } }, (b) =>
        applyBlock("rebrand", b, before, source, ""),
      );
      return true;
    }
    const source = `${text}\n${f?.outline || ""}`;
    if (aiMode === "designs") {
      const prompt = text || (f?.kind === "doc" ? "Suggest emails from this document." : "Revamp this email in the new design.");
      void chat.send("designs", { text: prompt, attachment: outlineAttachment(f), context: {} }, (b) =>
        applyBlock("designs", b, before, source, `${text} ${f?.outline || ""}`.slice(0, 4000)),
      );
      return true;
    }
    const prompt = text || "Use this file's content.";
    void chat.send("edit", { text: prompt, attachment: outlineAttachment(f), context: { email: toCompact(before) } }, (b) =>
      applyBlock("edit", b, before, source, ""),
    );
    return true;
  };

  /** "Apply" on a reply from a reopened thread: its result, onto the current email. */
  const reapply = (m: ChatMessage) => {
    const before = docRef.current;
    if (!m.block || !before) return;
    chat.markApplied(aiMode, m.id, applyBlock(aiMode, m.block, before, "", ""));
  };

  const chooseSuggestion = (sg: Suggestion) => {
    replaceDoc(clone(sg.doc), true);
    setCurrent(sg.saved ? { kind: "team", id: sg.saved } : { kind: "builtin", id: sg.doc.base });
    setShowSug(false);
    setOriginal(null);
    setView("edit");
  };

  /* ----- team templates ----- */
  const currentTeam = current.kind === "team" ? team.find((t) => t.id === current.id) : undefined;
  const saveTemplate = async () => {
    if (!doc || !saving?.name.trim()) return;
    const email = toCompact(doc);
    delete email.chrome; // a pair is chosen per email, not saved into the template
    try {
      const t = await saveTemplateM.mutateAsync({
        id: saving.update && currentTeam ? currentTeam.id : undefined,
        name: saving.name.trim(),
        description: saving.description.trim(),
        email,
      });
      notify(saving.update && currentTeam ? `Updated "${t.name}".` : `Saved "${t.name}" for the team.`);
      setSaving(null);
      setCurrent({ kind: "team", id: t.id });
    } catch (e) {
      notify(emailBuilderError(e), true);
    }
  };
  const deleteTemplate = async (t: EmailTemplateSummary) => {
    if (!window.confirm(`Delete the template "${t.name}" for everyone?`)) return;
    try {
      await deleteTemplateM.mutateAsync(t.id);
      await pick("builtin", "generic");
      notify(`Deleted "${t.name}".`);
    } catch (e) {
      notify(emailBuilderError(e), true);
    }
  };

  /* ----- output ----- */
  const copy = async (what: "html" | "text") => {
    try {
      await navigator.clipboard.writeText(what === "html" ? html : htmlToPlainText(html));
      setCopied(what);
      setTimeout(() => setCopied(""), 1600);
    } catch {
      notify("Your browser blocked the clipboard. Use Download instead.", true);
    }
  };
  const download = () => {
    const name =
      original && current.kind === "builtin"
        ? original.name.replace(/\.[a-z]+$/i, "") + "-choreo"
        : current.kind === "team"
          ? currentTeam?.name || "email"
          : `${current.id}-email-choreo`;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
    a.download = fileNameOf(name);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const setChrome = (fn: (c: Chrome | undefined) => Chrome | undefined) =>
    change((d) => {
      const c = fn(d.chrome ? clone(d.chrome) : undefined);
      if (c && (c.voHide || c.voLabel != null || Object.keys(c.foot || {}).length)) d.chrome = c;
      else delete d.chrome;
    });

  const savedRecent = useMemo(() => matchTemplates("", team), [team]);
  const savedMatches = useMemo(
    () => (aiMode !== "edit" && draft.trim().length >= 3 ? matchTemplates(draft, team).filter((t) => t.id !== current.id) : []),
    [aiMode, draft, team, current.id],
  );

  if (loadErr) {
    return <Alert severity="error">Couldn't load the email templates ({loadErr}). Reload the page.</Alert>;
  }

  const attachments =
    savedMatches.length > 0 || refImgs.length > 0 || file ? (
      <Stack spacing={1}>
        {savedMatches.length > 0 && (
          <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
            <Typography variant="caption" color="text.secondary">
              Saved templates that fit:
            </Typography>
            {savedMatches.map((t) => (
              <Chip key={t.id} size="small" variant="outlined" icon={<Save size={12} />} label={t.name} onClick={() => void pick("team", t.id)} />
            ))}
          </Stack>
        )}
        {refImgs.length > 0 && (
          <Stack direction="row" spacing={1}>
            {refImgs.map((im, k) => (
              <Box key={k} sx={{ position: "relative" }}>
                <Box component="img" src={im.url} alt={im.name} title={im.name} sx={{ width: 48, height: 48, objectFit: "cover", borderRadius: 1, border: 1, borderColor: "divider" }} />
                <IconButton
                  size="small"
                  aria-label="Remove image"
                  onClick={() => setRefImgs((l) => l.filter((_, j) => j !== k))}
                  sx={{ position: "absolute", top: -8, right: -8, p: 0.25, bgcolor: "background.paper", border: 1, borderColor: "divider" }}
                >
                  <X size={10} />
                </IconButton>
              </Box>
            ))}
          </Stack>
        )}
        {file && (
          <Chip
            size="small"
            icon={<Paperclip size={12} />}
            label={`${file.name} · ${Math.round(file.outline.length / 102.4) / 10} KB`}
            onDelete={() => setFile(null)}
            sx={{ alignSelf: "flex-start", maxWidth: "100%" }}
          />
        )}
      </Stack>
    ) : undefined;

  const emptyExtra =
    (aiMode === "designs" || aiMode === "design") && savedRecent.length > 0 ? (
      <Box sx={{ pt: 1 }}>
        <Typography variant="overline" color="text.secondary">
          Start from a saved template
        </Typography>
        <Stack spacing={0.75}>
          {savedRecent.map((t) => (
            <Button
              key={t.id}
              size="small"
              variant="outlined"
              color="inherit"
              startIcon={<Save size={14} />}
              onClick={() => void pick("team", t.id)}
              sx={{ justifyContent: "flex-start", textTransform: "none", borderColor: "divider", fontWeight: 400 }}
            >
              {t.name}
            </Button>
          ))}
        </Stack>
      </Box>
    ) : undefined;

  return (
    <Card variant="outlined" sx={{ display: "flex", flexDirection: { xs: "column", lg: "row" }, height: { lg: "calc(100vh - 210px)" }, minHeight: 640 }}>
      {/* ---------- AI chat ---------- */}
      <Box sx={{ width: { lg: 400 }, flexShrink: 0, borderRight: { lg: 1 }, borderBottom: { xs: 1, lg: 0 }, borderColor: "divider", minHeight: 0, height: { xs: 520, lg: "auto" } }}>
        <AiChat
          chat={chat}
          modes={MODES}
          mode={aiMode}
          onModeChange={(m) => setAiMode(m as Mode)}
          onSend={onSend}
          hasAttachments={!!file || (aiMode === "design" && refImgs.length > 0)}
          attachments={attachments}
          onFiles={(fs) => void onFiles(fs)}
          accept={ACCEPT}
          attachTitle="Attach an old email (.html, .eml), a document (PDF, .docx) or a reference image"
          emptyExtra={emptyExtra}
          inputRef={inputRef}
          draft={draft}
          onDraftChange={setDraft}
          messageAction={(m) =>
            m.block && !m.applied && hasChange(m.block) ? (
              <Button size="small" startIcon={<Check size={14} />} onClick={() => reapply(m)}>
                Apply
              </Button>
            ) : null
          }
        />
      </Box>

      {/* ---------- canvas ---------- */}
      <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: "flex", flexDirection: "column" }}>
        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center", px: 1.5, py: 1, borderBottom: 1, borderColor: "divider" }}>
          <Select
            size="small"
            value={`${current.kind}:${current.id}`}
            onChange={(e) => {
              const [k, ...rest] = String(e.target.value).split(":");
              void pick(k as "builtin" | "team", rest.join(":"));
            }}
            sx={{ minWidth: 200, fontSize: 13 }}
            inputProps={{ "aria-label": "Template" }}
          >
            <ListSubheader>Choreo Labs templates</ListSubheader>
            {builtins.map((t) => (
              <MenuItem key={t.id} value={`builtin:${t.id}`}>
                {t.name}
              </MenuItem>
            ))}
            {team.length > 0 && <ListSubheader>Team templates</ListSubheader>}
            {team.map((t) => (
              <MenuItem key={t.id} value={`team:${t.id}`}>
                {t.name}
              </MenuItem>
            ))}
          </Select>
          {isAdmin && currentTeam && (
            <Tooltip title="Delete this template">
              <IconButton size="small" onClick={() => void deleteTemplate(currentTeam)}>
                <Trash2 size={16} />
              </IconButton>
            </Tooltip>
          )}
          <ToggleButtonGroup size="small" exclusive value={view} onChange={(_e, v) => v && setView(v)}>
            <ToggleButton value="edit" aria-label="Edit">
              <Pencil size={14} />
            </ToggleButton>
            <ToggleButton value="preview" aria-label="Preview">
              <Eye size={14} />
            </ToggleButton>
          </ToggleButtonGroup>
          <ToggleButtonGroup size="small" exclusive value={width} onChange={(_e, v) => v && setWidth(v)}>
            <ToggleButton value="desktop" aria-label="Desktop">
              <Monitor size={14} />
            </ToggleButton>
            <ToggleButton value="mobile" aria-label="Mobile">
              <Smartphone size={14} />
            </ToggleButton>
          </ToggleButtonGroup>
          <Stack direction="row">
            <Tooltip title="Undo (Ctrl/⌘ Z)">
              <span>
                <IconButton size="small" disabled={!histN.past} onClick={undo}>
                  <Undo2 size={16} />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title="Redo (Ctrl/⌘ Shift Z)">
              <span>
                <IconButton size="small" disabled={!histN.future} onClick={redo}>
                  <Redo2 size={16} />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title="Back to the template as opened">
              <IconButton size="small" onClick={() => startDoc.current && replaceDoc(clone(startDoc.current), false)}>
                <RotateCcw size={16} />
              </IconButton>
            </Tooltip>
          </Stack>
          <Button size="small" variant={pairOpen ? "contained" : "outlined"} startIcon={<PanelTop size={14} />} onClick={() => setPairOpen((v) => !v)}>
            Header & footer
          </Button>
          <Box sx={{ flex: 1 }} />
          {isAdmin && (
            <Button
              size="small"
              variant="outlined"
              startIcon={<Save size={14} />}
              onClick={() => setSaving(saving ? null : { name: currentTeam?.name || "", description: currentTeam?.description || "", update: !!currentTeam })}
            >
              Save as template
            </Button>
          )}
          <Button size="small" variant="outlined" startIcon={copied === "html" ? <Check size={14} /> : <Copy size={14} />} onClick={() => void copy("html")}>
            {copied === "html" ? "Copied" : "Copy HTML"}
          </Button>
          <Tooltip title="Plain-text version for Pardot's Text tab">
            <Button size="small" variant="outlined" startIcon={copied === "text" ? <Check size={14} /> : <Copy size={14} />} onClick={() => void copy("text")}>
              {copied === "text" ? "Copied" : "Copy text"}
            </Button>
          </Tooltip>
          <Button size="small" variant="contained" startIcon={<Download size={14} />} onClick={download} disabled={!html}>
            Download
          </Button>
        </Stack>

        {notice && (
          <Alert severity={notice.bad ? "error" : "success"} onClose={() => setNotice(null)} sx={{ borderRadius: 0 }}>
            {notice.text}
          </Alert>
        )}

        {doc && pairOpen && (
          <HeaderFooterBar
            doc={doc}
            pairId={pairId}
            onPairChange={setPairId}
            editingId={editingPair}
            onEditingChange={setEditingPair}
            setChrome={setChrome}
            onClose={() => setPairOpen(false)}
            notify={notify}
          />
        )}

        {doc && doc.preheader.length > 0 && !showSug && (
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", px: 1.5, py: 0.75, borderBottom: 1, borderColor: "divider" }}>
            <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
              Inbox preview text
            </Typography>
            <PreheaderInput key={doc.preheader[0]} value={htmlToText(doc.preheader[0])} onCommit={(v) => change((d) => void (d.preheader[0] = encodeText(v)))} />
          </Stack>
        )}

        {isAdmin && saving && (
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center", px: 1.5, py: 1.25, borderBottom: 1, borderColor: "divider" }}>
            <TextField size="small" label="Template name" value={saving.name} onChange={(e) => setSaving({ ...saving, name: e.target.value })} sx={{ minWidth: 200 }} />
            <TextField
              size="small"
              label="When to use it"
              value={saving.description}
              onChange={(e) => setSaving({ ...saving, description: e.target.value })}
              sx={{ flex: 1, minWidth: 220 }}
            />
            {currentTeam && (
              <FormControlLabel
                control={<Checkbox size="small" checked={saving.update} onChange={(e) => setSaving({ ...saving, update: e.target.checked })} />}
                label={<Typography variant="body2">Update “{currentTeam.name}”</Typography>}
              />
            )}
            <Button size="small" variant="contained" disabled={!saving.name.trim() || saveTemplateM.isPending} onClick={() => void saveTemplate()}>
              Save
            </Button>
            <Button size="small" onClick={() => setSaving(null)}>
              Cancel
            </Button>
          </Stack>
        )}

        {suggestions.length > 0 && (
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", px: 1.5, py: 1, borderBottom: 1, borderColor: "divider" }}>
            <Button size="small" variant={showSug ? "contained" : "outlined"} startIcon={<Sparkles size={14} />} onClick={() => setShowSug(!showSug)}>
              {showSug ? "Back to the editor" : `Design suggestions (${suggestions.length})`}
            </Button>
          </Stack>
        )}

        {original && !showSug && (
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", px: 1.5, py: 1, borderBottom: 1, borderColor: "divider" }}>
            <Button size="small" variant={showOriginal ? "contained" : "outlined"} startIcon={<Eye size={14} />} onClick={() => setShowOriginal(!showOriginal)}>
              {showOriginal ? "Back to the new email" : "Compare with the original"}
            </Button>
            <Typography variant="caption" color="text.secondary" noWrap>
              {showOriginal ? `Original: ${original.name}` : `Rebuilt from ${original.name}`}
            </Typography>
            <Box sx={{ flex: 1 }} />
            <IconButton
              size="small"
              aria-label="Forget the original"
              onClick={() => {
                setOriginal(null);
                setShowOriginal(false);
              }}
            >
              <X size={14} />
            </IconButton>
          </Stack>
        )}

        <Divider />
        {showOriginal && original && !showSug ? (
          <Box sx={{ flex: 1, minHeight: 0, overflow: "auto", bgcolor: "#EEF0F3" }}>
            <iframe
              title="Original email"
              srcDoc={original.html}
              sandbox="allow-same-origin"
              style={{ display: "block", margin: "0 auto", border: 0, background: "#fff", width: width === "desktop" ? "100%" : 390, height: 1200 }}
              onLoad={(e) => {
                const f = e.currentTarget;
                const h = f.contentDocument?.documentElement?.scrollHeight;
                if (h) f.style.height = `${h + 8}px`;
              }}
            />
          </Box>
        ) : showSug && suggestions.length > 0 ? (
          <Box
            sx={{
              flex: 1,
              minHeight: 0,
              overflow: "auto",
              p: 2,
              display: "grid",
              gap: 2,
              gridTemplateColumns: { xs: "1fr", md: "1fr 1fr", xl: "1fr 1fr 1fr" },
              alignContent: "start",
            }}
          >
            {suggestions.map((sg, i) => (
              <Card key={i} variant="outlined" sx={{ display: "flex", flexDirection: "column" }}>
                <Box sx={{ position: "relative", height: 480, overflow: "hidden", bgcolor: "#EEF0F3" }}>
                  <iframe
                    title={`Suggestion ${i + 1}`}
                    srcDoc={sg.html}
                    sandbox=""
                    tabIndex={-1}
                    style={{ position: "absolute", top: 0, left: 0, border: 0, background: "#fff", pointerEvents: "none", transformOrigin: "top left", width: 680, height: 1500, transform: "scale(0.6)" }}
                  />
                </Box>
                <Stack spacing={1} sx={{ p: 2, flex: 1 }}>
                  <Typography variant="subtitle2">
                    {i + 1}. {sg.title}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
                    {sg.why}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {sg.saved ? "Saved template" : `Based on: ${infoOf(sg.doc.base)?.name || sg.doc.base}`}
                  </Typography>
                  {sg.missing.length > 0 && (
                    <Typography variant="caption" color="error" sx={{ wordBreak: "break-all" }}>
                      Missing link{sg.missing.length > 1 ? "s" : ""}: {sg.missing.join(", ")}
                    </Typography>
                  )}
                  <Button size="small" variant="contained" startIcon={<Check size={14} />} onClick={() => chooseSuggestion(sg)} sx={{ alignSelf: "flex-start" }}>
                    Use this design
                  </Button>
                </Stack>
              </Card>
            ))}
          </Box>
        ) : (
          <Box sx={{ flex: 1, minHeight: 0, overflow: "auto", bgcolor: "#EEF0F3" }}>
            {doc && lib ? (
              <EmailCanvas
                key={docId}
                doc={doc}
                lib={lib}
                rev={rev}
                width={width}
                mode={view}
                onChange={change}
                unlocked={!!editingPair}
                onLocked={() => setPairOpen(true)}
              />
            ) : (
              <Stack direction="row" spacing={1} sx={{ p: 4, alignItems: "center" }}>
                <CircularProgress size={16} />
                <Typography variant="body2" color="text.secondary">
                  Loading templates…
                </Typography>
              </Stack>
            )}
          </Box>
        )}
      </Box>
    </Card>
  );
}

function PreheaderInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  // remounted (key) when the email's preheader changes, so local text starts from it
  const [v, setV] = useState(value);
  return (
    <InputBase
      fullWidth
      value={v}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== value && onCommit(v)}
      onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.querySelector("input") ?? (e.target as HTMLInputElement)).blur()}
      sx={{ fontSize: 13 }}
    />
  );
}
