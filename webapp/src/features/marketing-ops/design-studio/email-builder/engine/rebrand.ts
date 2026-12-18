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

/* eslint-disable @typescript-eslint/no-explicit-any -- ported from the standalone email tool; kept close to the source (zero-width characters in the regexes are intended) */

// Ported from the standalone Choreo email tool (Choreo-email-builder @ cdf7d56).

/**
 * WSO2 → Choreo Labs in email content (code, no AI) — a safety net under the AI prompts.
 *
 *  - Product names follow the official naming guide ("Choreo product rebranding & naming"):
 *    WSO2 API Manager → Choreo API Manager, WSO2 Identity Server → Choreo Identity and Access Manager, …
 *  - Every other "WSO2" (the company) → "Choreo Labs".
 *  - Links to wso2.com (and www.wso2.com) → choreolabs.com, same path. Sub-domains (docs.wso2.com, …),
 *    email addresses, image URLs and names like WSO2Con are left as they are.
 */

const NAMES: [string, string][] = [
  ["WSO2 Developer Platform for OpenChoreo", "Choreo Internal Developer Platform"],
  ["WSO2 API Portal and MCP Hub", "Choreo API Portal and MCP Hub"],
  ["WSO2 API Control Plane", "Choreo API Control Plane"],
  ["WSO2 Identity Server", "Choreo Identity and Access Manager"],
  ["WSO2 API Manager", "Choreo API Manager"],
  ["WSO2 API Gateway", "Choreo API Gateway"],
  ["WSO2 AI Gateway", "Choreo AI Gateway"],
  ["WSO2 AI Workspace", "Choreo AI Workspace"],
  ["WSO2 Monetization", "Choreo Monetization"],
  ["WSO2 Event Gateway", "Choreo Event Gateway"],
  ["WSO2 Integrator", "Choreo Integrator"],
  ["WSO2 Agent Builder", "Choreo Agent Builder"],
  ["WSO2 Agent Manager", "Choreo Agent Manager"],
  ["WSO2 API Platform", "Choreo"],
  ["WSO2 Identity Platform", "Choreo"],
  ["WSO2 Engineering Platform", "Choreo"],
  ["WSO2 Integration Platform", "Choreo"],
  ["WSO2 Agent Platform", "Choreo"],
];
const NAME_RE = NAMES.map(([a, b]) => [new RegExp("(?<![\\w.@/-])" + a.replace(/ /g, "(?:\\s|&nbsp;|\\u00a0)+") + "(?![\\w-])", "g"), b] as [RegExp, string]);

/** wso2.com / www.wso2.com links → choreolabs.com (same path, query and fragment). */
export function rebrandUrl(u: string): string {
  return u.replace(/^(\s*(?:https?:)?\/\/)(?:www\.)?wso2\.com(?=$|[/?#:])/i, "$1choreolabs.com").replace(/^(\s*)(?:www\.)?wso2\.com(?=$|[/?#])/i, "$1choreolabs.com");
}

/** Text (plain, markdown links or HTML): product names, the company name and wso2.com URLs. */
export function rebrandText(s: string): string {
  if (!s || !/wso2/i.test(s)) return s;
  // URLs first (inside href="…", (…) markdown links, or bare in the text)
  let t = s.replace(/(^|[\s"'(=<>[])((?:https?:)?\/\/)?(?:www\.)?wso2\.com(?=$|[/?#\s"')<>\].,;:])/gi, (_m, pre, scheme) => pre + (scheme || "") + "choreolabs.com");
  NAME_RE.forEach(([re, b]) => (t = t.replace(re, b)));
  // the company: a stand-alone WSO2 (not WSO2Con, not in an address, path or e-mail)
  t = t.replace(/(?<![\w.@/-])WSO2(?:'s|’s)(?![\w])/g, (m) => "Choreo Labs" + m.charAt(4)); // WSO2's → Choreo Labs'
  t = t.replace(/(?<![\w.@/-])WSO2(?![\w@/-]|\.[a-z])/g, "Choreo Labs");
  return t;
}

/** Rebrand a whole compact email (what the AI returns): text fields, link fields and forms. Image URLs are kept. */
const LINK_KEYS = new Set(["url", "url2"]);
const KEEP_KEYS = new Set(["t", "kind", "base", "image", "photo", "name", "action", "fallback", "method", "type", "value", "ref", "height"]);
export function rebrandCompact<T>(c: T): T {
  const walk = (x: any, key = "", inForm = false): any => {
    if (typeof x === "string") {
      if (LINK_KEYS.has(key)) return rebrandUrl(x);
      if (KEEP_KEYS.has(key) && !(key === "name" && !inForm)) return x; // a speaker's "name" is text; a form field's "name" is not
      return rebrandText(x);
    }
    if (Array.isArray(x)) return x.map((v) => walk(v, key, inForm));
    if (x && typeof x === "object") {
      const form = inForm || x.t === "form";
      const out: any = {};
      for (const [k, v] of Object.entries(x)) out[k] = k === "hidden" ? v : walk(v, k, form);
      return out;
    }
    return x;
  };
  return walk(c);
}

/** In finished HTML: every link to wso2.com / www.wso2.com points to choreolabs.com (template chrome included). */
export function rebrandHrefs(html: string): string {
  return html.replace(/(\shref=")((?:https?:)?\/\/)(?:www\.)?wso2\.com(?=["/?#:])/gi, "$1$2choreolabs.com");
}
