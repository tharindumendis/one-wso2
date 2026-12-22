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

/* eslint-disable @typescript-eslint/no-explicit-any, no-irregular-whitespace -- ported from the standalone email tool; kept close to the source (zero-width characters in the regexes are intended) */

// Ported from the standalone Choreo email tool (Choreo-email-builder @ cdf7d56).

/**
 * Email Builder — forms (feedback surveys, Google Forms, …) in the Choreo Labs email style.
 *
 * An email may carry a real <form> (Apple Mail / iOS Mail submit it in place; Gmail and Outlook block it, so the
 * block always ends with an "Open the survey in your browser" link). Code reads a form out of any old or new email
 * (extractForm), keeps its exact action URL, field names, option values and hidden inputs, and draws it again in
 * the brand style (formHtml): grey panel, numbered questions, 1–5 pill scales with low/high captions, text fields,
 * orange pill submit button, dark-mode and mobile CSS (FORM_FEATURES, added to the head by headFix).
 *
 * The AI never writes field names: an attached email's forms are listed as [FORM n] in the outline and the AI
 * answers {"t":"form","ref":n}; code puts the extracted form there (FORM_REFS).
 */

export type QType = "scale" | "choice" | "checkbox" | "select" | "text" | "email" | "long";
export interface FormOption {
  value: string;
  label: string;
}
export interface FormQuestion {
  q: string;
  name: string;
  type: QType;
  options?: FormOption[];
  low?: string;
  high?: string;
  required?: boolean;
  placeholder?: string;
}
export interface FormSpec {
  action: string;
  method?: string;
  intro?: string;
  questions: FormQuestion[];
  hidden?: { name: string; value: string }[];
  submit?: string;
  fallback?: string;
}

/** Forms found by the last extractOutline() call, for {"t":"form","ref":n} in the AI's reply (1-based). */
export const FORM_REFS: FormSpec[] = [];

const FONT = "'Sora',system-ui,-apple-system,'Segoe UI',Arial,sans-serif";
const clean = (s: string) => s.replace(/ /g, " ").replace(/[ \t\r\n]+/g, " ").trim();
/** Text for element content (merge tags kept). */
const esc = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Attribute values: only quotes are escaped, so platform tags like <?= employee.emailAddress ?> or {{…}} stay as they are. */
const attr = (s: string) => String(s ?? "").replace(/"/g, "&quot;");

/** Google Forms: the browser link for a formResponse action. */
export function fallbackFor(action: string): string {
  const m = /^(https:\/\/docs\.google\.com\/forms\/(?:u\/\d+\/)?d\/(?:e\/)?[\w-]+)\/formResponse/.exec(action || "");
  return m ? m[1] + "/viewform" : "";
}

/* ------------------------------------------------------------------ reading a form */

const SKIP = /^(SCRIPT|STYLE|SELECT|OPTION|TEXTAREA|INPUT|BUTTON)$/;
const INLINE = /^(A|B|STRONG|EM|I|U|FONT|SPAN|SMALL|SUP|SUB|BR|IMG|INPUT)$/;
/** Text chunks (one per leaf block / label) inside `root`, in document order, with the element they come from. */
function chunks(root: Element): { t: string; el: Element }[] {
  const out: { t: string; el: Element }[] = [];
  const walk = (el: Element) => {
    if (SKIP.test(el.tagName)) return;
    const st = (el.getAttribute("style") || "").toLowerCase();
    if (/display\s*:\s*none/.test(st)) return;
    const blockKids = Array.from(el.children).some((c) => !INLINE.test(c.tagName) && clean(c.textContent || ""));
    const hasCtl = Array.from(el.children).some((c) => /^(INPUT|SELECT|TEXTAREA)$/.test(c.tagName));
    if ((!blockKids && !hasCtl) || el.tagName === "LABEL" || /^H\d$/.test(el.tagName) || el.tagName === "P") {
      const t = clean(el.textContent || "");
      if (t) out.push({ t, el });
      return;
    }
    // text nodes sitting next to elements
    el.childNodes.forEach((n) => {
      if (n.nodeType === 3) {
        const t = clean(n.textContent || "");
        if (t) out.push({ t, el });
      } else if (n.nodeType === 1) walk(n as Element);
    });
  };
  walk(root);
  return out;
}
const before = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & 4); // a comes before b
function lca(nodes: Element[]): Element {
  let c: Element | null = nodes[0];
  while (c && !nodes.every((n) => c!.contains(n))) c = c.parentElement;
  return c || nodes[0];
}
const optLabel = (inp: HTMLInputElement): string => {
  const lab = inp.closest("label") || (inp.labels && inp.labels[0]);
  if (lab) return clean(lab.textContent || "");
  // text right after the control (same cell)
  let t = "";
  for (let n = inp.nextSibling; n && !t; n = n.nextSibling) t = clean(n.textContent || "");
  return t || inp.value;
};

/** Read one <form> (its controls may sit outside it in broken table markup; `form.elements` still has them). */
export function extractForm(form: HTMLFormElement): { spec: FormSpec; regions: Element[] } | null {
  const els = Array.from(form.elements) as (HTMLInputElement & HTMLTextAreaElement & HTMLSelectElement)[];
  const hidden: { name: string; value: string }[] = [];
  let submit = "";
  const groups: { name: string; type: string; ctl: any[] }[] = [];
  els.forEach((e) => {
    const tag = e.tagName;
    const type = (e.getAttribute("type") || (tag === "TEXTAREA" ? "textarea" : tag === "SELECT" ? "select" : tag === "BUTTON" ? "submit" : "text")).toLowerCase();
    if (type === "hidden") {
      if (e.name) hidden.push({ name: e.name, value: e.getAttribute("value") ?? "" });
      return;
    }
    if (/^(submit|image|button)$/.test(type)) {
      if (!submit) submit = clean(e.getAttribute("value") || e.textContent || e.getAttribute("alt") || "");
      return;
    }
    if (type === "reset" || !e.name) return;
    const g = groups.find((x) => x.name === e.name);
    if (g) g.ctl.push(e);
    else groups.push({ name: e.name, type, ctl: [e] });
  });
  if (!groups.length) return null;

  const visible = groups.flatMap((g) => g.ctl) as Element[];
  const regions: Element[] = [];
  const questions: FormQuestion[] = [];
  groups.forEach((g, gi) => {
    // region: the largest ancestor holding this group's controls and no other question's controls
    let R = lca(g.ctl);
    const others = visible.filter((c) => !g.ctl.includes(c));
    for (let p = R.parentElement; p && p.tagName !== "BODY" && p.tagName !== "FORM" && !others.some((o) => p!.contains(o)); p = p.parentElement) R = p;
    // never swallow the previous question's region or the text after the last control of the last group only
    regions.push(R);
    const first = g.ctl[0] as Element, last = g.ctl[g.ctl.length - 1] as Element;
    const opts: FormOption[] =
      g.type === "radio" || g.type === "checkbox"
        ? g.ctl.map((c: HTMLInputElement) => ({ value: c.getAttribute("value") ?? "on", label: optLabel(c) }))
        : g.type === "select"
          ? Array.from((g.ctl[0] as HTMLSelectElement).querySelectorAll("option")).filter((o) => clean(o.textContent || "") && o.getAttribute("value") !== "").map((o) => ({ value: o.getAttribute("value") ?? clean(o.textContent || ""), label: clean(o.textContent || "") }))
          : [];
    const optSet = new Set(opts.map((o) => o.label.toLowerCase()));
    const labelEls = new Set<Element>();
    g.ctl.forEach((c: HTMLInputElement) => {
      const l = c.closest("label");
      if (l && g.type !== "text" && g.type !== "textarea" && g.type !== "email") labelEls.add(l);
    });
    // the question's own <label for="…"> — old templates often point it at the field NAME (entry.123), not an id
    const doc = form.ownerDocument;
    const forLab = (() => {
      const c = g.ctl[0] as Element;
      const byId = c.id ? doc.querySelector(`label[for="${CSS.escape(c.id)}"]`) : null;
      const byName = doc.querySelector(`label[for="${CSS.escape(g.name)}"]`);
      const l = byId || byName;
      return l && !l.contains(c) ? l : null;
    })();
    const ch = chunks(R).filter((x) => !optSet.has(x.t.toLowerCase()) && ![...labelEls].some((l) => l.contains(x.el)) && !(forLab && (forLab.contains(x.el) || x.el.contains(forLab))));
    const pre = ch.filter((x) => before(x.el, first) || x.el.contains(first)).map((x) => x.t);
    const post = ch.filter((x) => before(last, x.el) && !x.el.contains(last)).map((x) => x.t).filter((t) => !/open .*browser|not working|survey in your/i.test(t));
    // a text field's own label
    let label = forLab ? clean(forLab.textContent || "") : "";
    if (!label && g.type !== "radio" && g.type !== "checkbox") {
      const c = g.ctl[0] as HTMLInputElement;
      label = clean((c.labels && c.labels[0]?.textContent) || "");
    }
    const aria = clean((g.ctl[0] as Element).getAttribute("aria-label") || "");
    const numeric = opts.length >= 3 && opts.length <= 11 && opts.every((o, i) => /^\d+$/.test(o.value) && (i === 0 || +o.value === +opts[i - 1].value + 1));
    const type: QType =
      g.type === "radio" ? (numeric ? "scale" : "choice") : g.type === "checkbox" ? "checkbox" : g.type === "select" ? "select" : g.type === "textarea" ? "long" : g.type === "email" ? "email" : "text";
    // the question often sits just above the region (a row of its own): the nearest text before it with no controls
    const above = (): string => {
      let n: Element | null = R;
      for (let depth = 0; n && depth < 4 && n.tagName !== "FORM" && n.tagName !== "BODY"; depth++, n = n.parentElement) {
        for (let s = n.previousElementSibling; s; s = s.previousElementSibling) {
          if (visible.some((c) => s!.contains(c)) || regions.some((r) => r !== R && (r.contains(s!) || s!.contains(r)))) return "";
          const t = clean(s.textContent || "");
          if (t) {
            regions.push(s);
            return t;
          }
        }
      }
      return "";
    };
    let q = label || "";
    let low = "", high = "";
    let rest = pre;
    if (type === "scale") {
      if (post.length >= 2) [low, high] = [post[0], post[post.length - 1]];
      else if (post.length === 1) {
        high = post[0];
        if (pre.length >= 2 || pre.length === 1) {
          low = pre[pre.length - 1];
          rest = pre.slice(0, -1);
        }
      }
    }
    if (!q) q = rest.join(" ") || above() || aria;
    if (type === "scale" && low && !q) {
      q = low;
      low = "";
    }
    const req = /\*\s*$/.test(q) || g.ctl.some((c: Element) => c.hasAttribute("required") || c.getAttribute("aria-required") === "true");
    q = q.replace(/\s*\*\s*$/, "").replace(/^\s*(?:Q\s*)?\d{1,2}\s*[.):]\s*/i, "").trim() || `Question ${gi + 1}`;
    const ph = g.type === "textarea" || g.type === "text" || g.type === "email" ? clean(g.ctl[0].getAttribute("placeholder") || "") : "";
    questions.push({ q, name: g.name, type, ...(opts.length ? { options: opts } : {}), ...(low ? { low } : {}), ...(high ? { high } : {}), ...(req ? { required: true } : {}), ...(ph ? { placeholder: ph } : {}) });
  });

  // text in the form that belongs to no question: an intro line, and the "open in your browser" link
  const action = form.getAttribute("action") || "";
  let fallback = "";
  form.querySelectorAll("a[href]").forEach((a) => {
    const h = a.getAttribute("href") || "";
    if (!fallback && (/docs\.google\.com\/forms|forms\.(gle|office)|survey|typeform|viewform/i.test(h) || /browser|survey|form/i.test(a.textContent || ""))) fallback = h;
  });
  const inQ = (el: Element) => regions.some((r) => r.contains(el) || el.contains(r));
  const intro = chunks(form)
    .filter((x) => !inQ(x.el) && !x.el.closest("a") && !/open .*browser|not working|survey in your/i.test(x.t) && x.t !== submit)
    .map((x) => x.t)
    .join(" ")
    .slice(0, 400);
  return {
    spec: {
      action,
      method: (form.getAttribute("method") || "POST").toUpperCase(),
      ...(intro ? { intro } : {}),
      questions,
      hidden,
      submit: submit && !/^submit$/i.test(submit) ? submit : "Submit feedback",
      fallback: fallback || fallbackFor(action),
    },
    regions,
  };
}

/** One-line summary of a form for the AI's outline. */
export function formOutline(n: number, f: FormSpec): string {
  const qs = f.questions
    .map((q, i) => {
      const how =
        q.type === "scale"
          ? `scale ${q.options?.[0]?.value}–${q.options?.[q.options.length - 1]?.value}${q.low || q.high ? `, ${q.low || "…"} → ${q.high || "…"}` : ""}`
          : q.type === "long"
            ? "long answer"
            : q.type === "text" || q.type === "email"
              ? "short answer"
              : `${q.type}: ${(q.options || []).map((o) => o.label).join(" / ")}`;
      return `${i + 1}) ${q.q} (${how}${q.required ? ", required" : ""})`;
    })
    .join(" ");
  return `[FORM ${n}] ${f.questions.length} question${f.questions.length > 1 ? "s" : ""}${f.intro ? ` — ${f.intro}` : ""}: ${qs} · submit: ${f.submit || "Submit"}${f.fallback ? ` · browser link: ${f.fallback}` : ""} [/FORM]`;
}

/* ------------------------------------------------------------------ the AI's / a saved form → a safe spec */

const str = (v: unknown, max = 600) => (typeof v === "string" ? v.slice(0, max) : "");
/** Clean a form from JSON. Field names, values, hidden inputs and the action come from `prev` when the JSON lacks them. */
export function normalizeForm(raw: any, prev?: FormSpec): FormSpec | null {
  if (!raw || typeof raw !== "object") return prev || null;
  const ref = typeof raw.ref === "number" || /^\d+$/.test(String(raw.ref ?? "")) ? FORM_REFS[+raw.ref - 1] : undefined;
  const base = ref || prev;
  const qsIn: any[] = Array.isArray(raw.questions) ? raw.questions : base ? base.questions : [];
  const types: QType[] = ["scale", "choice", "checkbox", "select", "text", "email", "long"];
  const questions: FormQuestion[] = qsIn
    .map((q: any, i: number) => {
      if (!q || typeof q !== "object") return null;
      const old = base?.questions.find((x) => x.name && x.name === q.name) || base?.questions[i];
      const type = types.includes(q.type) ? (q.type as QType) : old?.type || "text";
      const name = str(q.name, 200) || old?.name || `entry.${i + 1}`;
      const optsIn = Array.isArray(q.options) ? q.options : old?.options;
      const options = (optsIn || [])
        .map((o: any, j: number) => (typeof o === "string" || typeof o === "number" ? { value: old?.options?.[j]?.value ?? String(o), label: String(o) } : o && typeof o === "object" ? { value: str(o.value, 300) || old?.options?.[j]?.value || str(o.label, 300), label: str(o.label, 300) || str(o.value, 300) } : null))
        .filter(Boolean) as FormOption[];
      if ((type === "scale" || type === "choice" || type === "checkbox" || type === "select") && !options.length) {
        if (type !== "scale") return null;
        for (let v = 1; v <= 5; v++) options.push({ value: String(v), label: String(v) });
      }
      const out: FormQuestion = { q: str(q.q) || str(q.question) || old?.q || `Question ${i + 1}`, name, type };
      if (options.length && type !== "text" && type !== "email" && type !== "long") out.options = options;
      const low = typeof q.low === "string" ? q.low : old?.low;
      const high = typeof q.high === "string" ? q.high : old?.high;
      if (type === "scale" && low) out.low = low.slice(0, 80);
      if (type === "scale" && high) out.high = high.slice(0, 80);
      const req = typeof q.required === "boolean" ? q.required : old?.required;
      if (req) out.required = true;
      const ph = typeof q.placeholder === "string" ? q.placeholder : old?.placeholder;
      if (ph) out.placeholder = ph.slice(0, 120);
      return out;
    })
    .filter(Boolean) as FormQuestion[];
  if (!questions.length) return null;
  const hiddenIn = Array.isArray(raw.hidden) ? raw.hidden : base?.hidden || [];
  const hidden = hiddenIn
    .filter((h: any) => h && typeof h === "object" && typeof h.name === "string" && h.name)
    .map((h: any) => ({ name: h.name.slice(0, 200), value: typeof h.value === "string" ? h.value.slice(0, 500) : "" }));
  const action = str(raw.action, 1000) || base?.action || "";
  return {
    action,
    method: /^get$/i.test(str(raw.method) || base?.method || "") ? "GET" : "POST",
    ...((typeof raw.intro === "string" ? raw.intro : base?.intro) ? { intro: (typeof raw.intro === "string" ? raw.intro : base!.intro!).slice(0, 400) } : {}),
    questions,
    hidden,
    submit: str(raw.submit, 60) || base?.submit || "Submit feedback",
    fallback: str(raw.fallback, 1000) || base?.fallback || fallbackFor(action),
  };
}

export const SAMPLE_FORM: FormSpec = {
  action: "https://docs.google.com/forms/d/e/YOUR-FORM-ID/formResponse",
  method: "POST",
  questions: [
    { q: "How would you rate your experience?", name: "entry.1000001", type: "scale", options: [1, 2, 3, 4, 5].map((v) => ({ value: String(v), label: String(v) })), low: "Very poor", high: "Excellent", required: true },
    { q: "Anything we could do better?", name: "entry.1000002", type: "long", placeholder: "Share your thoughts (optional)" },
  ],
  hidden: [],
  submit: "Submit feedback",
  fallback: "https://docs.google.com/forms/d/e/YOUR-FORM-ID/viewform",
};

/* ------------------------------------------------------------------ drawing a form in the brand style */

const ARROW = "  &rarr;";
/** Google Forms link with one answer filled in (opens in the browser). Other hosts: the plain survey link. */
function prefill(f: FormSpec, name: string, value: string): string {
  const fb = f.fallback || "";
  if (!/docs\.google\.com\/forms\/.*\/viewform/.test(fb) || !/^entry\.\d+$/.test(name)) return fb;
  return fb + (fb.includes("?") ? "&" : "?") + "usp=pp_url&" + encodeURIComponent(name) + "=" + encodeURIComponent(value);
}
const href = (u: string) => attr(u).replace(/&(?!amp;)/g, "&amp;");

/**
 * The form in the brand style, in two versions so it works in every email client:
 *  - LIVE  — a real <form> (radio pills, fields, Submit). Shown only where forms really submit: Apple Mail and iOS Mail
 *            (CSS gate: @supports (-webkit-backdrop-filter), which webmail clients strip and only Safari's engine has).
 *  - LINKS — the same panel drawn with links: every answer opens the survey in the browser with that answer filled in
 *            (Google Forms prefill), text questions and the button open the survey. Shown everywhere else: Gmail (web and
 *            apps), Outlook (desktop, Mac, Outlook.com, apps), Yahoo, Samsung, Thunderbird — and by default if CSS is stripped.
 *  Outlook desktop never sees the live form at all (inside <!--[if !mso]>). Without a survey link only the live form is drawn.
 * `ef(path, html)` wraps editable text in the builder canvas; while editing only the live form is drawn.
 */
export function formHtml(f: FormSpec, ef?: (path: string, html: string) => string): string {
  const editing = !!ef;
  const E = ef || ((_p: string, h: string) => h);
  const live = panel(f, "live", E);
  if (editing || !f.fallback) return wrap(live, f);
  const gate = `<!--[if !mso]><!--><style type="text/css">
  @supports (-webkit-backdrop-filter: none) {
    .form-live { display: block !important; max-height: none !important; overflow: visible !important; }
    .form-link { display: none !important; max-height: 0 !important; overflow: hidden !important; }
  }
  u + .body .form-live, u + #body .form-live, [class~="x_form-live"] { display: none !important; }
  u + .body .form-link, u + #body .form-link, [class~="x_form-link"] { display: block !important; max-height: none !important; }
</style>
              <div class="form-live" style="display:none; max-height:0; overflow:hidden; mso-hide:all;">
${wrap(live, f)}
              </div><!--<![endif]-->`;
  return `${gate}
              <div class="form-link">
${wrap(panel(f, "link", E), f, true)}
              </div>`;
}

function wrap(inner: string, f: FormSpec, links = false): string {
  const table = `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" class="dm-panel" bgcolor="#F4F6FA" style="width:100%; background-color:#F4F6FA; border:1px solid #E6E8ED; border-radius:16px; border-collapse:separate;">
                  <tr>
                    <td class="form-pad" style="padding:32px 32px 32px;">
                  <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">
${inner}
                  </table>
                    </td>
                  </tr>
                </table>`;
  if (links)
    return `              <!-- ===================== FEEDBACK FORM · links version (Gmail, Outlook, Yahoo, …): each answer opens the survey with it filled in ===================== -->
              <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="margin:0 0 40px;"><tr><td style="padding:0;">
                ${table}
              </td></tr></table>
              <!-- ===================== END FEEDBACK FORM ===================== -->`;
  return `              <!-- ===================== FEEDBACK FORM (Choreo Labs style) =====================
                   Field names, action URL and hidden inputs are kept from the original form, so responses still reach it. -->
              <form action="${attr(f.action)}" method="${f.method === "GET" ? "GET" : "POST"}" target="_blank" style="margin:0 0 40px; padding:0;">
                ${table}
              </form>
              <!-- ===================== END FEEDBACK FORM ===================== -->`;
}

function panel(f: FormSpec, mode: "live" | "link", ef: (path: string, html: string) => string): string {
  const L = mode === "link";
  const I = "                ";
  const qp = `font-family:${FONT}; font-size:16px; line-height:24px; font-weight:600; color:#050A1C; mso-line-height-rule:exactly;`;
  const pill = `display:block; padding:9px 0; background-color:#FFFFFF; border:1px solid #DDE0E6; border-radius:999px; font-family:${FONT}; font-size:15px; line-height:20px; font-weight:600; color:#050A1C; cursor:pointer; white-space:nowrap;`;
  const row = `display:block; padding:11px 16px; background-color:#FFFFFF; border:1px solid #DDE0E6; border-radius:12px; font-family:${FONT}; font-size:15px; line-height:22px; font-weight:600; color:#050A1C; cursor:pointer; text-align:left;`;
  const field = `display:block; width:100%; box-sizing:border-box; margin:0; padding:12px 16px; background-color:#FFFFFF; border:1px solid #DDE0E6; border-radius:12px; font-family:${FONT}; font-size:15px; line-height:22px; color:#050A1C;`;
  const cap = `font-family:${FONT}; font-size:12px; line-height:16px; color:#5B6275;`;
  const input = (type: string, name: string, value: string) => `<input type="${type}" name="${attr(name)}" value="${attr(value)}" style="margin:0 ${type === "radio" || type === "checkbox" ? 6 : 0}px 0 0; vertical-align:-2px; accent-color:#FF4600;">`;
  /** A link drawn as a bordered box (td carries the background and border, so Outlook desktop draws it too). */
  const box = (url: string, inner: string, radius: number, pad: string, align: string, extra = "", cls = "dm-pill") =>
    `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0" style="border-collapse:separate;"><tr><td align="${align}" bgcolor="#FFFFFF" class="${cls}" style="background-color:#FFFFFF; border:1px solid #DDE0E6; border-radius:${radius}px; mso-padding-alt:${pad};"><a href="${href(url)}" target="_blank" class="dm-head" style="display:block; padding:${pad}; font-family:${FONT}; ${extra}color:#050A1C; text-decoration:none;">${inner}</a></td></tr></table>`;
  const parts: string[] = [];
  if (f.intro) parts.push(`${I}    <tr>\n${I}      <td style="padding:0 0 24px;"><p class="dm-text" style="margin:0; font-family:${FONT}; font-size:16px; line-height:27px; color:#3F465C; mso-line-height-rule:exactly;">${ef("intro", esc(f.intro))}</p></td>\n${I}    </tr>`);
  f.questions.forEach((q, i) => {
    const firstRow = i === 0 && !f.intro;
    const lastQ = i === f.questions.length - 1, pb = lastQ ? 0 : 24; // the submit row brings its own space
    const td = firstRow ? `class="form-q" style="padding:0 0 ${pb}px;"` : `class="form-q dm-qrule" style="padding:24px 0 ${pb}px; border-top:1px solid #DDE0E6;"`;
    const id = `fq${i + 1}`;
    const star = q.required ? ` <span aria-hidden="true" style="color:#D2461B;">*</span>` : "";
    // number in its own column so a wrapped question lines up with its first line, not under the number; regular weight like body text
    const nw = f.questions.length >= 10 ? 34 : 26;
    const numTd = `<td valign="top" width="${nw}" class="dm-muted" style="width:${nw}px; padding:0; font-family:${FONT}; font-size:16px; line-height:24px; font-weight:400; color:#5B6275; mso-line-height-rule:exactly;">${i + 1}.</td>`;
    let body = "";
    if (q.type === "scale" && q.options?.length) {
      const n = q.options.length, w = Math.floor(10000 / n) / 100, small = n > 6;
      const cells = q.options
        .map((o, j) => {
          const lab = `<span class="dm-head" style="color:#050A1C;">${ef(`o.${i}.${j}`, esc(o.label))}</span>`;
          const inner = L
            ? box(prefill(f, q.name, o.value), lab, 999, small ? "8px 0" : "9px 0", "center", `font-size:${small ? 13 : 15}px; line-height:20px; font-weight:600; white-space:nowrap; `)
            : `<label class="dm-pill" style="${small ? pill.replace("font-size:15px", "font-size:13px").replace("padding:9px 0", "padding:8px 0") : pill}">${input("radio", q.name, o.value)}${lab}</label>`;
          return `${I}            <td class="scale-td" width="${w}%" align="center" style="width:${w}%; padding:0 ${small ? 2 : 3}px;">\n${I}              ${inner}\n${I}            </td>`;
        })
        .join("\n");
      body += `\n${I}          <table role="${L ? "presentation" : "radiogroup"}"${L ? "" : ` aria-labelledby="${id}"`} width="100%" border="0" cellpadding="0" cellspacing="0" style="border-collapse:separate;">\n${I}            <tr>\n${cells}\n${I}            </tr>\n${I}          </table>`;
      if (q.low || q.high)
        body += `\n${I}          <table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0">\n${I}            <tr>\n${I}              <td align="left" class="dm-muted" style="${cap} padding-top:8px;">${ef(`low.${i}`, esc(q.low || ""))}</td>\n${I}              <td align="right" class="dm-muted" style="${cap} padding-top:8px;">${ef(`high.${i}`, esc(q.high || ""))}</td>\n${I}            </tr>\n${I}          </table>`;
    } else if ((q.type === "choice" || q.type === "checkbox" || (L && q.type === "select")) && q.options?.length) {
      const t = q.type === "checkbox" ? "checkbox" : "radio";
      body += `\n${I}          <table role="${L ? "presentation" : t === "radio" ? "radiogroup" : "group"}"${L ? "" : ` aria-labelledby="${id}"`} width="100%" border="0" cellpadding="0" cellspacing="0" style="border-collapse:separate;">\n${q.options
        .map((o, j) => {
          const lab = `<span class="dm-head" style="color:#050A1C;">${ef(`o.${i}.${j}`, esc(o.label))}</span>`;
          const inner = L ? box(prefill(f, q.name, o.value), lab, 12, "11px 16px", "left", "font-size:15px; line-height:22px; font-weight:600; text-align:left; ") : `<label class="dm-pill" style="${row}">${input(t, q.name, o.value)}${lab}</label>`;
          return `${I}            <tr><td style="padding:0 0 ${j === q.options!.length - 1 ? 0 : 8}px;">${inner}</td></tr>`;
        })
        .join("\n")}\n${I}          </table>`;
    } else if (L) {
      // a text question: a field-looking box that opens the survey
      body += `\n${I}          ${box(f.fallback || "", `<span class="dm-muted" style="color:#5B6275; font-weight:400;">${esc(q.placeholder || (q.type === "long" ? "Share your thoughts" : "Type your answer"))} &rarr;</span>`, 12, q.type === "long" ? "12px 16px 52px" : "12px 16px", "left", "font-size:15px; line-height:22px; ", "dm-field")}`;
    } else if (q.type === "select" && q.options?.length) {
      body += `\n${I}          <select id="${id}-in" name="${attr(q.name)}" class="dm-field" style="${field} height:48px;"><option value="">Choose…</option>${q.options.map((o) => `<option value="${attr(o.value)}">${esc(o.label)}</option>`).join("")}</select>`;
    } else if (q.type === "long") {
      body += `\n${I}          <textarea id="${id}-in" name="${attr(q.name)}" rows="4" placeholder="${attr(q.placeholder || "Share your thoughts (optional)")}" class="dm-field" style="${field} min-height:112px; resize:vertical;"></textarea>`;
    } else {
      body += `\n${I}          <input id="${id}-in" type="${q.type === "email" ? "email" : "text"}" name="${attr(q.name)}" placeholder="${attr(q.placeholder || "")}" class="dm-field" style="${field} height:48px;">`;
    }
    const qText = `${ef(`q.${i}`, esc(q.q))}${star}`;
    const isField = !L && (q.type === "long" || q.type === "text" || q.type === "email" || q.type === "select");
    const head = `<table role="presentation" width="100%" border="0" cellpadding="0" cellspacing="0"><tr>${numTd}<td valign="top" style="padding:0 0 14px;">${
      isField ? `<label for="${id}-in" id="${id}" class="dm-head" style="display:block; margin:0; ${qp}">${qText}</label>` : `<p${L ? "" : ` id="${id}"`} class="dm-head" style="margin:0; ${qp}">${qText}</p>`
    }</td></tr></table>`;
    parts.push(`${I}    <!-- Question ${i + 1} -->\n${I}    <tr>\n${I}      <td ${td}>\n${I}        ${head}${body}\n${I}      </td>\n${I}    </tr>`);
  });
  const note = `margin:24px 0 0; font-family:${FONT}; font-size:13px; line-height:20px; color:#5B6275; mso-line-height-rule:exactly;`;
  if (L) {
    const google = /docs\.google\.com\/forms\//.test(f.fallback || "");
    const label = "Open the survey";
    parts.push(
      `${I}    <!-- Open the survey: primary pill button (a link, works in every client) -->\n${I}    <tr>\n${I}      <td class="form-send" align="left" style="padding:24px 0 0;">\n${I}        <table role="presentation" border="0" cellpadding="0" cellspacing="0" class="form-btn" style="border-collapse:separate;"><tr><td align="center" bgcolor="#FF4600" style="background-color:#FF4600; background-image:linear-gradient(#FF4600,#FF4600); border-radius:999px; mso-padding-alt:15px 31px;"><a href="${href(f.fallback || "")}" target="_blank" class="btn-primary" style="display:inline-block; padding:15px 31px; border:0; border-radius:999px; background-color:#FF4600; background-image:linear-gradient(#FF4600,#FF4600); font-family:${FONT}; font-size:16px; line-height:20px; font-weight:600; color:#000000; text-decoration:none; white-space:nowrap;"><span class="btn-dark-txt" style="color:#000000; -webkit-text-fill-color:#000000;">${label}${ARROW}</span></a></td></tr></table>\n${I}        <p class="dm-muted" style="${note}">${google ? "Tap an answer to open the survey in your browser with it already filled in." : "The survey opens in your browser."}</p>\n${I}      </td>\n${I}    </tr>`,
    );
    return parts.join("\n");
  }
  const hidden = (f.hidden || []).map((h) => `${I}        <input type="hidden" name="${attr(h.name)}" value="${attr(h.value)}" />`).join("\n");
  const fb = f.fallback
    ? `\n${I}        <p class="dm-muted" style="${note}">Form not working in your email app? <a href="${href(f.fallback)}" target="_blank" class="dm-link" style="color:#050A1C; text-decoration:underline; font-weight:600;">Open the survey in your browser</a>.</p>`
    : "";
  const label = (f.submit || "Submit feedback").replace(/\s*(→|&rarr;)\s*$/, "");
  parts.push(
    `${I}    <!-- Submit: primary pill button -->\n${I}    <tr>\n${I}      <td class="form-send" align="left" style="padding:24px 0 0;">\n${hidden ? hidden + "\n" : ""}${I}        <input type="submit" value="${attr(label)}${ARROW}" class="btn-primary form-submit" style="-webkit-appearance:none; appearance:none; display:inline-block; margin:0; padding:15px 31px; border:0; border-radius:999px; background-color:#FF4600; background-image:linear-gradient(#FF4600,#FF4600); font-family:${FONT}; font-size:16px; line-height:20px; font-weight:600; color:#000000; -webkit-text-fill-color:#000000; cursor:pointer;" />${fb}\n${I}      </td>\n${I}    </tr>`,
  );
  return parts.join("\n");
}

/** Head CSS the form needs (added by headFix only when the template's head lacks it). */
export const FORM_FEATURES = [
  {
    cls: "form-submit",
    base: ".form-submit:hover { background-image: none !important; background-color: #FF6A3D !important; }",
    mobile: ".form-submit { display: block !important; width: 100% !important; text-align: center !important; }",
    dark: ".form-submit:hover { background-color: #FFFFFF !important; }",
  },
  { cls: "form-pad", mobile: ".form-pad  { padding: 24px 16px !important; }" },
  { cls: "scale-td", mobile: ".scale-td  { padding: 0 2px !important; }\n    .scale-td label, .scale-td a { font-size: 14px !important; padding: 8px 0 !important; }" },
  { cls: "form-btn", mobile: ".form-btn { width: 100% !important; }\n    .form-btn a { display: block !important; text-align: center !important; }" },
  {
    cls: "dm-pill",
    base: ".dm-pill:hover { border-color: #FF4600 !important; }",
    dark: ".dm-pill  { background-color: #262626 !important; border-color: #4A4A4A !important; color: #FFFFFF !important; }",
    ogs: "[data-ogsb] .dm-pill { background-color: #262626 !important; }",
  },
  {
    cls: "dm-field",
    dark: ".dm-field { background-color: #262626 !important; border-color: #4A4A4A !important; color: #FFFFFF !important; }",
    ogs: "[data-ogsb] .dm-field { background-color: #262626 !important; }",
  },
  {
    cls: "dm-panel",
    dark: ".dm-panel { background-color: #1C1C1C !important; border-color: #3A3A3A !important; }",
    ogs: "[data-ogsb] .dm-panel { background-color: #1C1C1C !important; }",
  },
  { cls: "dm-qrule", dark: ".dm-qrule { border-top-color: #3A3A3A !important; }", ogs: "[data-ogsc] .dm-qrule { border-top-color: #3A3A3A !important; }" },
];
