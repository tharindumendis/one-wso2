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
// The block catalogue the AI prompts were written from (backend prompts/*.md).

/**
 * Email Builder block catalogue — shared by the browser engine
 * (src/components/tools/email/engine.ts) and the AI endpoint (api/email-ai.ts).
 * Field `slot` = position of the value in the block's pattern.
 */

export interface FieldSpec {
  key: string;
  label: string;
  slot: number;
  /** Other slots that always carry the same value (e.g. image alt = name). */
  mirror?: number[];
  kind?: "text" | "rich" | "url" | "title";
  long?: boolean;
}
export interface KindSpec {
  label: string;
  fields: FieldSpec[];
  /** List kinds: fields of one item. */
  item?: FieldSpec[];
  itemLabel?: string;
}

const T = (key: string, label: string, slot: number, extra: Partial<FieldSpec> = {}): FieldSpec => ({ key, label, slot, kind: "text", ...extra });
const R = (key: string, label: string, slot: number, extra: Partial<FieldSpec> = {}): FieldSpec => ({ key, label, slot, kind: "rich", long: true, ...extra });
const U = (key: string, label: string, slot: number, extra: Partial<FieldSpec> = {}): FieldSpec => ({ key, label, slot, kind: "url", ...extra });

export const KINDS: Record<string, KindSpec> = {
  eyebrow: { label: "Eyebrow", fields: [T("text", "Eyebrow", 0)] },
  badge: { label: "Badge image", fields: [U("url", "Link", 0), U("image", "Image URL", 1), T("alt", "Alt text", 2)] },
  headline: { label: "Headline", fields: [T("text", "Headline", 0, { long: true })] },
  lead: { label: "Lead", fields: [T("text", "Lead", 0, { long: true })] },
  "hero-cta": { label: "Hero button", fields: [T("label", "Label", 1), U("url", "Link", 0)] },
  banner: { label: "Banner image", fields: [U("url", "Link", 0), U("image", "Image URL", 1), T("alt", "Alt text (event name)", 2)] },
  "event-cols": {
    label: "Event details",
    fields: [T("label1", "Label 1", 0), T("value1", "Value 1", 1), T("label2", "Label 2", 2), T("value2", "Value 2", 3), T("label3", "Label 3", 4), T("value3", "Value 3", 5)],
  },
  label: { label: "Label", fields: [T("text", "Label", 0)] },
  speakers: {
    label: "Speakers",
    fields: [],
    itemLabel: "Speaker",
    item: [T("name", "Name", 4, { mirror: [2] }), T("role", "Role", 5), U("url", "LinkedIn / profile link", 0, { mirror: [3] }), U("photo", "Photo URL (72×72)", 1)],
  },
  greeting: { label: "Greeting", fields: [T("text", "Greeting", 0)] },
  paragraph: { label: "Paragraph", fields: [R("text", "Paragraph", 0)] },
  heading: { label: "Section heading", fields: [T("text", "Heading", 0)] },
  learnlist: { label: "Dot list", fields: [], itemLabel: "Item", item: [T("title", "Title", 0), R("detail", "Detail", 1, { long: false })] },
  button: { label: "Button", fields: [T("label", "Label", 1), U("url", "Link", 0)] },
  "button-plain": { label: "Button", fields: [T("label", "Label", 1), U("url", "Link", 0)] },
  buttons: { label: "Button pair", fields: [T("label", "Primary label", 1), U("url", "Primary link", 0), T("label2", "Secondary label", 3), U("url2", "Secondary link", 2)] },
  signoff: { label: "Sign-off", fields: [T("text", "Sign-off", 0)] },
  "signature-name": { label: "Signature name", fields: [T("text", "Name", 0)] },
  "signature-title": { label: "Signature title", fields: [T("text", "Title", 0)] },
  "signature-photo": { label: "Signature with photo", fields: [T("name", "Name", 2, { mirror: [1] }), T("title", "Title (new line = line break)", 3, { long: true }), U("photo", "Photo URL", 0)] },
  "issue-title": { label: "Issue title", fields: [T("title", "Title", 0), T("date", "Issue date", 1)] },
  "section-label": { label: "Section label", fields: [T("text", "Label", 0)] },
  "feature-heading": { label: "Feature heading", fields: [T("text", "Heading", 0, { long: true })] },
  linklist: { label: "Link list", fields: [], itemLabel: "Link", item: [R("title", "Link ([text](https://url))", 0, { long: false })] },
  grouplist: { label: "Contact list", fields: [], itemLabel: "Contact", item: [T("name", "Name", 0), T("email", "Email / detail", 1), T("purpose", "Purpose", 2)] },
  logo: { label: "Logo image", fields: [U("image", "Image URL", 0), T("alt", "Alt text", 1)] },
  "section-break": { label: "Section break", fields: [] },
  image: { label: "Image", fields: [U("image", "Image URL", 1), T("alt", "Alt text", 2), U("url", "Link (optional)", 0)] },
  spacer: { label: "Space", fields: [T("height", "Height in px", 0)] },
  divider: { label: "Divider line", fields: [] },
  html: { label: "AI design", fields: [] },
  stories: { label: "Story list", fields: [], itemLabel: "Story", item: [{ key: "title", label: "Title ([text](link) to link it)", slot: 0, kind: "title" }, R("summary", "Summary", 1)] },
};

export const SECTION_LABELS: Record<string, string> = {
  hero: "Hero (navy)",
  "banner-section": "Banner",
  event: "Event details",
  "speakers-section": "Speakers",
  letter: "Letter (white)",
  "nl-header": "Newsletter header",
  tile: "Tile",
  "plain-letter": "Letter",
  custom: "AI design",
};

export const KIND_HINTS: Record<string, string> = {
  eyebrow: "Small kicker above the headline",
  headline: "Big title",
  lead: "Intro line under the title",
  "hero-cta": "Orange button on navy",
  badge: "Small image (badge, logo)",
  greeting: "Hi {{first name}},",
  paragraph: "Text",
  heading: "Bold sub-heading",
  learnlist: "Dot list with titles",
  linklist: "Dot list of links",
  grouplist: "Name, email and purpose per row",
  logo: "Small logo or badge image",
  "section-break": "40px space, a line, 40px space",
  button: "One orange button",
  "button-plain": "One button",
  buttons: "Primary + secondary button",
  image: "Full-width image",
  divider: "Thin line",
  spacer: "Empty space",
  tile: "Grey card with its own blocks",
  signoff: "Cheers,",
  "signature-name": "Your name",
  "signature-title": "Your title",
  "signature-photo": "Name, title and photo",
  "section-label": "Small orange label",
  "feature-heading": "Card title",
  label: "Small label",
  speakers: "Speaker list",
};

/** Blocks a person may add in each section kind. */
export const ADDABLE: Record<string, string[]> = {
  hero: ["eyebrow", "headline", "lead", "hero-cta", "badge", "spacer"],
  letter: ["greeting", "paragraph", "heading", "learnlist", "linklist", "grouplist", "button", "buttons", "image", "section-break", "divider", "spacer", "tile", "signoff", "signature-name", "signature-title"],
  tile: ["logo", "section-label", "feature-heading", "heading", "paragraph", "button", "image", "divider", "spacer", "signature-name", "signature-title"],
  "plain-letter": ["greeting", "paragraph", "heading", "button-plain", "image", "divider", "spacer", "signature-photo"],
  "speakers-section": ["label", "speakers", "spacer"],
};

/** Sections a person may add (from the "+ Add section" menu). */
export const ADDABLE_SECTIONS = ["hero", "banner-section", "event", "speakers-section", "letter"];

export const TEMPLATE_INFO: Record<string, { name: string; use: string }> = {
  generic: { name: "Generic", use: "Standard send: navy hero, letter, button pair, signature." },
  "generic-no-hero": { name: "Generic, no hero", use: "Plain, personal-feeling send without the navy hero." },
  plain: { name: "Plain letter", use: "One-to-one letter: logo, text, one button, signature with photo." },
  newsletter: { name: "Newsletter", use: "Monthly newsletter: editorial tile, story list, CTO tile." },
  training: { name: "Training", use: "Course launch: Now live eyebrow, Enroll Now CTA." },
  certification: { name: "Certification", use: "Exam confirmation: badge, three dot lists, portal CTA." },
  summit: { name: "Summit", use: "In-person event: image banner, Date/Time/Venue, keynote speaker." },
  "new-joiners": { name: "New joiners (HR)", use: "Internal welcome for new joiners: link list, contact lists split by section breaks, feedback tile." },
  "webinar-1": { name: "Webinar · 1 speaker", use: "Webinar invite with one speaker and one CTA." },
  "webinar-2": { name: "Webinar · 2 speakers", use: "Webinar invite with two speakers and a button pair." },
  "webinar-3": { name: "Webinar · 3 speakers", use: "Webinar invite with three speakers." },
  "webinar-4": { name: "Webinar · 4 speakers", use: "Webinar invite with four speakers." },
};

