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
//  - AI chat (the shared AiWorkspace, four modes): Claude returns small JSON or body
//    rows; code builds the HTML and checks links and images. The tool's part is
//    emailTool below: what each mode sends and what its results do to the email.
//  - Team templates and header & footer pairs, stored in Marketing Ops.
// Ported from the standalone Choreo email tool's EmailBuilder.tsx.

import { useCallback, useEffect, useMemo, useState } from "react";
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
  AiWorkspace,
  applyChange,
  useWorkHistory,
  type AiToolDef,
  type ApplyResult,
  type Change,
  type ChangeOption,
  type ChatAttachment,
  type ChatModeDef,
  type Step,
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
import { EmailCanvas } from "./canvas/EmailCanvas";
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
import { rebrandCompact, rebrandUrl } from "./engine/rebrand";
import { sanitizeDesign } from "./engine/design";
import { docxToOutline, pdfToOutline } from "./engine/docs";
import { htmlToPlainText } from "./engine/toText";
import { useDraft } from "./useDraft";

type Mode = "edit" | "designs" | "rebrand" | "design";
type Attached = { name: string; outline: string; raw: string; kind: "email" | "doc" };
type Suggestion = { title: string; why: string; doc: Doc; html: string; missing: string[]; saved?: string };
/** what a send keeps for applying its result: the user's copy (link checks) and the request (saved-template matches) */
type SendMeta = { source: string; query: string };

const ACCEPT =
  "image/png,image/jpeg,image/webp,image/gif,.html,.htm,.eml,.txt,.md,.pdf,.docx,text/html,text/plain,message/rfc822,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const MODES: ChatModeDef[] = [
  {
    id: "edit",
    label: "Edit",
    placeholder: "Ask for a change, or paste new copy…",
    hint: "Changes the email on the right. Undo is in the toolbar.",
    streamed: false,
    state: true,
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
    state: true,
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

/** An attached email or document, as the outline the chat modes send. Images are read by the workspace. */
async function readAttachment(f: File): Promise<Attached> {
  const isPdf = /\.pdf$/i.test(f.name) || f.type === "application/pdf";
  const isDocx = /\.docx$/i.test(f.name) || f.type.includes("wordprocessingml");
  if (isPdf || isDocx) {
    let outline: string;
    try {
      const buf = await f.arrayBuffer();
      outline = isPdf ? await pdfToOutline(buf) : await docxToOutline(buf);
    } catch (e) {
      throw new Error(`Couldn't read ${f.name} (${e instanceof Error ? e.message : String(e)}).`);
    }
    if (!outline.replace(/^(SUBJECT|\[LINK\]).*$/gm, "").trim()) {
      throw new Error(isPdf ? "No text found in that PDF (it may be scanned images)." : "No text found in that document.");
    }
    return { name: f.name, outline, raw: "", kind: "doc" };
  }
  if (/\.doc$/i.test(f.name)) throw new Error("Old .doc files can't be read. Save it as .docx or PDF.");
  const text = await f.text();
  const outline = extractOutline(text);
  if (!outline.trim()) throw new Error("No content found in that file.");
  return { name: f.name, outline, raw: text, kind: "email" };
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

/**
 * The WSO2 → Choreo Labs safety net on what Claude wrote: each step's new value, read as
 * the field it goes into. The parts of the email Claude left alone are not touched (the
 * templates' own sample copy still names WSO2 products).
 */
function rebrandStep(st: Step): Step {
  if (st.op !== "set" && st.op !== "insert") return st;
  const key = st.path.split("/").pop() ?? "";
  return { ...st, value: rebrandCompact({ [key]: st.value })[key] };
}

/** An AI design's body rows, when the compact email is one (a single custom section); else null. */
function designRows(c: unknown): string | null {
  const secs = (c as { sections?: { kind?: string; blocks?: { t?: string; html?: unknown }[] }[] } | null)?.sections;
  if (!Array.isArray(secs) || secs.length !== 1 || secs[0]?.kind !== "custom") return null;
  const b = secs[0].blocks?.find((x) => x.t === "html");
  return typeof b?.html === "string" ? b.html : null;
}

function fileNameOf(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + ".html";
}

export function EmailBuilderEditor() {
  const libQ = useEmailLibrary();
  const lib: Lib | null = libQ.data ?? null;
  const loadErr = libQ.error ? emailBuilderError(libQ.error) : "";
  const [current, setCurrent] = useState<{ kind: "builtin" | "team"; id: string }>({ kind: "builtin", id: "generic" });
  // the email, with undo / redo for edits on the canvas and results from Claude alike
  const history = useWorkHistory<Doc>(clone);
  const doc = history.work;
  const { change, replace: replaceDoc, undo, redo, current: currentDoc } = history;
  const [aiMode, setAiMode] = useState<Mode>("edit");
  const [draft, setDraft] = useState("");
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

  const templates = useEmailTemplates();
  const team = useMemo(() => templates.data ?? [], [templates.data]);
  const fetchTemplate = useFetchTemplate();
  const saveTemplateM = useSaveTemplate();
  const deleteTemplateM = useDeleteTemplate();
  const { isAdmin } = useMarketingOpsGate(); // only admins save, update or delete team templates

  const notify = useCallback((text: string, bad = false) => setNotice({ text, bad }), []);
  useEffect(() => {
    if (!notice || notice.bad) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  // the built-in library: the active version in Marketing Ops (~210 KB), read once per page
  useEffect(() => {
    // opens the first email once the library arrives (data from the server, once per page)
    if (lib && !currentDoc()) replaceDoc(fromTemplate("generic", lib), true);
  }, [lib, currentDoc, replaceDoc]);
  /** the built-in templates' names and uses, by id, in dropdown order */
  const builtins = useMemo(() => lib?.info ?? [], [lib]);
  const infoOf = (id: string) => builtins.find((t) => t.id === id);

  const html = useMemo(() => (doc && lib ? render(doc, lib) : ""), [doc, lib]);

  /** Opening another email keeps the chosen header & footer pair on it. */
  const withPair = (d: Doc): Doc => {
    const c = currentDoc()?.chrome;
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

  /* ----- what a chat message carries ----- */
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

  /* ----- applying Claude's results (the workspace puts the new email through undo) ----- */
  /** After Claude's change applied: the screen follows it, and code checks the user's links and images made it in. */
  /** The email from a compact state: an AI design from its rows, otherwise from the templates' blocks. */
  const docFrom = (c: Compact, prev?: Doc): Doc => {
    const rows = designRows(c);
    if (rows !== null) return fromDesign(rows, lib!, prev && designOf(prev) ? prev : undefined);
    return fromCompact(c, lib!, prev && c.base === prev.base ? prev : undefined);
  };

  /**
   * Code's safety nets on Claude's change: an AI design's rows are cleaned (sanitizeDesign), and
   * the WSO2 → Choreo Labs rebrand runs on every other value Claude wrote.
   */
  const fixChange = (c: Change): { change: Change; notes: string[] } => {
    const fixes: string[] = [];
    const steps = c.steps.map((st): Step => {
      if (st.op !== "set" && st.op !== "insert") return st;
      const whole = st.path === "";
      const rows = whole ? designRows(st.value) : st.path.endsWith("/html") && typeof st.value === "string" ? st.value : null;
      if (rows === null) return rebrandStep(st);
      const clean = sanitizeDesign(rows, lib!);
      if (!clean.rows) throw new Error("I couldn't use the design from this reply. Ask me to try again.");
      fixes.push(...clean.fixes);
      const value = whole ? { ...(st.value as Compact), sections: [{ kind: "custom", blocks: [{ t: "html", html: clean.rows }] }] } : clean.rows;
      return { ...st, value };
    });
    return { change: { ...c, steps }, notes: fixes.length ? ["Fixed in code:\n• " + fixes.join("\n• ")] : [] };
  };

  const afterChange = (before: Compact, after: Compact, source: string): string[] => {
    if (!lib) return [];
    if (designRows(after) !== null && designRows(before) === null) setCurrent({ kind: "builtin", id: "generic" });
    else if (after.base !== before.base) setCurrent({ kind: "builtin", id: after.base });
    setShowSug(false);
    setShowOriginal(false);
    setView("edit");
    const h = render(docFrom(after), lib);
    const missL = missingLinks(source, h);
    const imgs = Array.from(
      new Set((source.match(/^\[IMAGE\][^|]*\|\s*(\S+)/gm) || []).map((l) => l.replace(/^\[IMAGE\][^|]*\|\s*/, ""))),
    );
    const missI = imgs.filter((u) => !decodeEntities(h).includes(u) && !missL.includes(u));
    return [missL.length ? `Links not in the email: ${missL.join(", ")}` : "", missI.length ? `Images not in the email: ${missI.join(", ")}` : ""];
  };

  /** New designs: each option is a change; nothing applies until one is picked. */
  const applyOptions = (data: unknown, source: string, query: string): ApplyResult<Doc> => {
    const live = currentDoc();
    if (!lib || !live) return {};
    const now = toCompact(live);
    const chrome = live.chrome;
    const out: Suggestion[] = [];
    for (const o of ((data as { options?: ChangeOption[] }).options || []).slice(0, 3)) {
      try {
        const d = docFrom(applyChange(now, fixChange(o.change).change).state as Compact);
        if (chrome && pairId) d.chrome = clone(chrome);
        if (!d.sections.length) continue;
        const h = render(d, lib);
        out.push({ title: o.title || infoOf(d.base)?.name || "Suggestion", why: o.why, doc: d, html: h, missing: missingLinks(source, h) });
      } catch {
        // an option that can't be built is left out
      }
    }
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

  /** Things code can do without the AI: the reply, or null to ask Claude. */
  const local = (text: string): string | null => {
    const t = text.trim().toLowerCase();
    if (/^(undo|undo that|go back)$/.test(t)) {
      undo();
      return "Undone.";
    }
    if (/^redo$/.test(t)) {
      redo();
      return "Redone.";
    }
    if (t.length < 70 && /\btemplate\b|^(use|open|switch to|start with)\b/.test(t)) {
      const teamHit = team.find((x) => t.includes(x.name.toLowerCase()));
      if (teamHit) {
        void pick("team", teamHit.id);
        return `Opened "${teamHit.name}".`;
      }
      const hit = builtins.find((ti) => t.includes(ti.name.toLowerCase()) || t.includes(ti.id));
      if (hit && /^(use|open|switch|start|change|load)\b/.test(t)) {
        void pick("builtin", hit.id);
        return `Opened the ${hit.name} template.`;
      }
    }
    return null;
  };

  /** The Email Builder as an AI tool: what each mode sends, and what its results do. */
  const emailTool: AiToolDef<Doc, Attached, SendMeta> = {
    id: "email_builder",
    url: urls.aiChat,
    modes: MODES,
    files: {
      accept: ACCEPT,
      title: "Attach an old email (.html, .eml), a document (PDF, .docx) or a reference image",
      maxBytes: 10_000_000,
      read: readAttachment,
      label: (f) => `${f.name} · ${Math.round(f.outline.length / 102.4) / 10} KB`,
      modeFor: (_f, m) => (m === "rebrand" || m === "design" ? m : "designs"),
      images: { max: 4, modes: ["design"] },
    },
    prepare: ({ mode, text, files, images: imgs, work: before, earlier }) => {
      if (!lib) return null;
      const f = files[0] ?? null;
      if (!text && !f && !(mode === "design" && imgs.length)) return null;
      if (mode === "edit" && text && !f) {
        const reply = local(text);
        if (reply) return { reply };
      }
      if (mode === "design") {
        const prompt = text || (imgs.length ? "Design an email like this reference, in our brand." : f ? "Design a new email from this." : "Design an email.");
        return { input: { text: prompt, attachment: chatAttachment(f, true), images: imgs, context: { design: designOf(before) } } };
      }
      if (mode === "rebrand") {
        const attachment = chatAttachment(f, false);
        const prompt =
          text || (f?.kind === "doc" ? "Create an email from this document in our Choreo Labs templates." : "Rebrand this email into our Choreo Labs templates.");
        const said = earlier
          .filter((m) => m.role === "user")
          .map((m) => m.text + (m.ctx ?? ""))
          .join("\n");
        return {
          input: { text: prompt, attachment, context: {} },
          meta: { source: `${said}\n${prompt}\n${attachment?.text ?? ""}`, query: "" },
        };
      }
      const source = `${text}\n${f?.outline || ""}`;
      if (mode === "designs") {
        const prompt = text || (f?.kind === "doc" ? "Suggest emails from this document." : "Revamp this email in the new design.");
        return {
          input: { text: prompt, attachment: outlineAttachment(f), context: {} },
          meta: { source, query: `${text} ${f?.outline || ""}`.slice(0, 4000) },
        };
      }
      const prompt = text || "Use this file's content.";
      return { input: { text: prompt, attachment: outlineAttachment(f), context: {} }, meta: { source, query: "" } };
    },
    apply: (_mode, block, _before, meta) => {
      if (block.kind === "options") return applyOptions(block.data, meta?.source ?? "", meta?.query ?? "");
      return {}; // an older thread's result (email_patch, email, html_rows, email_suggestions): no longer applied
    },
    canApply: (block) => block.kind === "change" || block.kind === "options",
    // the compact email (ids on sections and blocks) is what Claude changes; chrome stays the editor's
    state: {
      toState: (d) => toCompact(d),
      fromState: (state, prev) => {
        if (!lib) return prev;
        const next = docFrom(state as Compact, prev);
        next.chrome = prev.chrome ? clone(prev.chrome) : undefined;
        return next;
      },
      fixChange,
      applied: (before, after, meta) => afterChange(before as Compact, after as Compact, meta?.source ?? ""),
    },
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

  const composerExtra =
    savedMatches.length > 0 ? (
      <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
        <Typography variant="caption" color="text.secondary">
          Saved templates that fit:
        </Typography>
        {savedMatches.map((t) => (
          <Chip key={t.id} size="small" variant="outlined" icon={<Save size={12} />} label={t.name} onClick={() => void pick("team", t.id)} />
        ))}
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
    <AiWorkspace
      tool={emailTool}
      history={history}
      mode={aiMode}
      onModeChange={(m) => setAiMode(m as Mode)}
      draft={draft}
      onDraftChange={setDraft}
      onNotice={notify}
      composerExtra={composerExtra}
      emptyExtra={emptyExtra}
    >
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
            <Tooltip title={history.undoLabel ? `Undo ${history.undoLabel} (Ctrl/⌘ Z)` : "Undo (Ctrl/⌘ Z)"}>
              <span>
                <IconButton size="small" disabled={!history.canUndo} onClick={undo}>
                  <Undo2 size={16} />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title={history.redoLabel ? `Redo ${history.redoLabel} (Ctrl/⌘ Shift Z)` : "Redo (Ctrl/⌘ Shift Z)"}>
              <span>
                <IconButton size="small" disabled={!history.canRedo} onClick={redo}>
                  <Redo2 size={16} />
                </IconButton>
              </span>
            </Tooltip>
            <Tooltip title="Back to the template as opened">
              <IconButton size="small" onClick={history.restart}>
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
            <PreheaderInput value={htmlToText(doc.preheader[0])} onCommit={(v) => change((d) => void (d.preheader[0] = encodeText(v)))} />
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
                key={history.gen}
                doc={doc}
                lib={lib}
                rev={history.rev}
                width={width}
                mode={view}
                onChange={change}
                unlocked={!!editingPair}
                onLocked={() => setPairOpen(true)}
                onKey={history.onKeyDown}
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
    </AiWorkspace>
  );
}

function PreheaderInput({ value, onCommit }: { value: string; onCommit: (v: string) => void }) {
  const d = useDraft(value, onCommit);
  return (
    <InputBase
      fullWidth
      value={d.value}
      onChange={(e) => d.onChange(e.target.value)}
      onBlur={d.onBlur}
      onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.querySelector("input") ?? (e.target as HTMLInputElement)).blur()}
      sx={{ fontSize: 13 }}
    />
  );
}
