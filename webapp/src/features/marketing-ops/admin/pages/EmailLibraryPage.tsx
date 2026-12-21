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

// Marketing Admin → Email Library: the Email Builder's built-in templates, kept in
// versions in Marketing Ops (one is active). An admin adds or replaces a template by
// uploading the designer's HTML: the server builds it and checks the HTML comes back
// byte for byte; this page then checks it with the editor's own engine (every part is
// one the editor can edit, and an email made from it survives saving), shows it, and
// makes the outline the AI reads. Publish writes a new version and makes it active;
// any older version can be made active again, exported, or imported elsewhere.
// Import also takes the standalone tool's built library.json (fromBuiltLibrary).

import { useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  LinearProgress,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@wso2/oxygen-ui";
import { MARKETING_OPS_EYEBROW } from "@constants/marketingOpsApps";
import MarketingOpsShell from "../../components/MarketingOpsShell";
import { emailBuilderError } from "../../api/useEmailBuilder";
import {
  useActivateLibraryVersion,
  useCheckLibraryItem,
  useEmailLibrary,
  useExportLibraryVersion,
  useImportLibrary,
  useLibraryVersions,
  usePublishLibraryItem,
  type LibraryExport,
  type LibraryItem,
} from "../../api/useEmailLibrary";
import {
  KINDS,
  SECTION_LABELS,
  clone,
  fromCompact,
  fromTemplate,
  isContainer,
  render,
  toCompact,
  type Block,
  type Compact,
  type Doc,
  type Lib,
  type TemplateInfo,
} from "../../design-studio/email-builder/engine/engine";

// parts the editor shows but doesn't edit
const FIXED_KINDS = new Set(["static", "gap"]);

/** The example the AI reads: the compact email, long text cut, lists at most 3 items. */
function trimOutline(x: unknown): unknown {
  if (typeof x === "string") return x.length > 90 ? x.slice(0, 87) + "…" : x;
  if (Array.isArray(x)) return x.slice(0, 3).map(trimOutline);
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, trimOutline(v)]));
  return x;
}

/** The editor's own check of a built template; returns its preview and outline. */
function editorCheck(id: string, lib: Lib): { problems: string[]; html: string; outline: Compact | null } {
  try {
    const doc = fromTemplate(id, lib);
    const unknown = new Set<string>();
    const walk = (blocks: Block[]) =>
      blocks.forEach((b) => {
        if (isContainer(b)) {
          if (!SECTION_LABELS[b.k]) unknown.add(b.k);
          walk(b.blocks);
        } else if (!KINDS[b.k] && !FIXED_KINDS.has(b.k)) unknown.add(b.k);
      });
    doc.sections.forEach((s) => {
      if (!SECTION_LABELS[s.k]) unknown.add(s.k);
      walk(s.blocks);
    });
    const problems = [...unknown].map((k) => `The editor can't edit "${k}" parts yet.`);
    const html = render(doc, lib);
    if (render(fromCompact(clone(toCompact(doc)), lib), lib) !== html)
      problems.push("An email made from it changes when it's saved and opened again.");
    return { problems, html, outline: trimOutline(toCompact(doc)) as Compact };
  } catch {
    return { problems: ["The editor couldn't open it."], html: "", outline: null };
  }
}

/** A template's own HTML from its built parts (the builder's render; no editor changes). */
function rawRender(t: Doc, patterns: Record<string, string>): string {
  const fill = (p: string, v: string[]) => p.replace(/⟦(\d+)⟧/g, (_m, i: string) => v[Number(i)] ?? "");
  const block = (b: Block): string => {
    if ("blocks" in b) return patterns[b.shell].replace("⟦inner⟧", b.blocks.map(block).join("\n"));
    if ("items" in b)
      return (
        patterns[b.head] +
        b.items.map((it, i) => fill(patterns[it.p ?? ""], it.v).replaceAll("⟦#⟧", String(i + 1))).join("") +
        patterns[b.foot] +
        b.tail
      );
    return fill(patterns[b.p], b.v);
  };
  return fill(patterns[t.prefix], t.preheader) + "\n" + t.sections.map((s) => block(s) + "\n").join("") + patterns[t.suffix];
}

/**
 * A built library.json ({templates, patterns}, as the standalone tool makes it) as an
 * import file: each template's HTML rebuilt from its parts, its outline made here, its
 * name and use taken from the active library (else its id). The server rebuilds and
 * checks every template from that HTML.
 */
function fromBuiltLibrary(file: { templates: Record<string, Doc>; patterns: Record<string, string> }, info: TemplateInfo[], fileName: string): LibraryExport {
  const lib: Lib = { templates: file.templates, patterns: file.patterns };
  const known = info.map((t) => t.id).filter((id) => id in file.templates);
  const ids = [...known, ...Object.keys(file.templates).filter((id) => !known.includes(id))];
  const items = ids.map((id) => {
    const t = info.find((x) => x.id === id);
    return {
      id,
      name: t?.name ?? id,
      use: t?.use ?? "",
      html: rawRender(file.templates[id], file.patterns),
      outline: trimOutline(toCompact(fromTemplate(id, lib))) as Compact,
    };
  });
  return { format: "email-library/1", note: `Imported from ${fileName}`, items };
}

interface Draft {
  isNew: boolean;
  id: string;
  name: string;
  use: string;
  fileName: string;
  html: string;
  note: string;
  /** after Check: what failed, or the preview and outline */
  problems: string[] | null;
  preview: string;
  outline: Compact | null;
}

const newDraft = (t?: { id: string; name: string; use: string }): Draft => ({
  isNew: !t,
  id: t?.id ?? "",
  name: t?.name ?? "",
  use: t?.use ?? "",
  fileName: "",
  html: "",
  note: "",
  problems: null,
  preview: "",
  outline: null,
});

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "");

function download(name: string, data: unknown) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export default function EmailLibraryPage() {
  const lib = useEmailLibrary();
  const versions = useLibraryVersions();
  const checkM = useCheckLibraryItem();
  const publishM = usePublishLibraryItem();
  const activateM = useActivateLibraryVersion();
  const importM = useImportLibrary();
  const exportVersion = useExportLibraryVersion();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
  const importRef = useRef<HTMLInputElement | null>(null);

  const active = lib.data;
  const templates = active?.info ?? [];
  const busy = checkM.isPending || publishM.isPending || activateM.isPending || importM.isPending;
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const fail = (e: unknown) => setNotice({ text: emailBuilderError(e), bad: true });

  const chooseFile = async (f: File | undefined) => {
    if (!f) return;
    set({ fileName: f.name, html: await f.text(), problems: null, preview: "", outline: null });
  };

  const check = async () => {
    if (!draft) return;
    try {
      const r = await checkM.mutateAsync({ id: draft.id.trim(), name: draft.name, use: draft.use, html: draft.html });
      const own = r.problems[draft.id.trim()] ?? [];
      const other = Object.entries(r.problems)
        .filter(([k]) => k !== draft.id.trim())
        .flatMap(([k, p]) => p.map((x) => `${k}: ${x}`));
      if (own.length || other.length || !r.library) {
        set({ problems: [...own, ...other], preview: "", outline: null });
        return;
      }
      const c = editorCheck(draft.id.trim(), r.library);
      set({ problems: c.problems, preview: c.html, outline: c.problems.length ? null : c.outline });
    } catch (e) {
      fail(e);
    }
  };

  const renameOnly = !!draft && !draft.isNew && !draft.html;
  const canPublish =
    !!draft && !!active?.version && !!draft.name.trim() && !!draft.id.trim() && (renameOnly || (draft.problems?.length === 0 && !!draft.outline));

  const publish = async () => {
    if (!draft || !active?.version) return;
    const item: LibraryItem = { id: draft.id.trim(), name: draft.name.trim(), use: draft.use.trim() };
    if (!renameOnly) Object.assign(item, { html: draft.html, outline: draft.outline });
    try {
      const r = await publishM.mutateAsync({ base_version: active.version, note: draft.note.trim(), item });
      setDraft(null);
      setNotice({ text: `Published version ${r.version}.` });
    } catch (e) {
      fail(e);
    }
  };

  const makeActive = async (version: number) => {
    if (!window.confirm(`Make version ${version} the active library for everyone?`)) return;
    try {
      await activateM.mutateAsync(version);
      setNotice({ text: `Version ${version} is active.` });
    } catch (e) {
      fail(e);
    }
  };

  const doExport = async (version: number) => {
    try {
      download(`email-library-v${version}.json`, await exportVersion(version));
    } catch (e) {
      fail(e);
    }
  };

  const doImport = async (f: File | undefined) => {
    if (!f) return;
    try {
      const raw = JSON.parse(await f.text()) as Partial<LibraryExport> & { templates?: Record<string, Doc>; patterns?: Record<string, string> };
      let file: LibraryExport;
      if (raw.format === "email-library/1" && Array.isArray(raw.items)) file = raw as LibraryExport;
      else if (raw.templates && raw.patterns && typeof raw.templates === "object") {
        try {
          file = fromBuiltLibrary({ templates: raw.templates, patterns: raw.patterns }, templates, f.name);
        } catch {
          throw new Error("This library.json couldn't be read.");
        }
      } else throw new Error("This isn't an email library file.");
      if (!window.confirm(`Import ${file.items.length} templates from "${f.name}" as a new active version?`)) return;
      const r = await importM.mutateAsync({ ...file, note: file.note || `Imported from ${f.name}` });
      setNotice({ text: `Imported as version ${r.version}.` });
    } catch (e) {
      fail(e);
    } finally {
      if (importRef.current) importRef.current.value = "";
    }
  };

  return (
    <MarketingOpsShell
      eyebrow={MARKETING_OPS_EYEBROW.admin}
      title="Email Library"
      subtitle={active?.version ? `Version ${active.version} · ${templates.length} templates` : undefined}
    >
      <Stack spacing={2}>
        {notice && (
          <Alert severity={notice.bad ? "error" : "success"} onClose={() => setNotice(null)}>
            {notice.text}
          </Alert>
        )}
        {(lib.error || versions.error) && <Alert severity="error">{emailBuilderError(lib.error || versions.error)}</Alert>}
        {busy && <LinearProgress />}

        <Card variant="outlined">
          <CardContent>
            <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="subtitle1" sx={{ flex: 1 }}>
                Templates
              </Typography>
              <Button size="small" variant="contained" disabled={!!draft || !active} onClick={() => setDraft(newDraft())}>
                Add template
              </Button>
            </Stack>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Name</TableCell>
                    <TableCell>Id</TableCell>
                    <TableCell>Use</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {templates.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell>{t.name}</TableCell>
                      <TableCell sx={{ fontFamily: "monospace" }}>{t.id}</TableCell>
                      <TableCell>{t.use}</TableCell>
                      <TableCell align="right">
                        <Button size="small" disabled={!!draft} onClick={() => setDraft(newDraft(t))}>
                          Change
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </CardContent>
        </Card>

        {draft && (
          <Card variant="outlined">
            <CardContent>
              <Typography variant="subtitle1" sx={{ mb: 1.5 }}>
                {draft.isNew ? "New template" : `Change ${draft.id}`}
              </Typography>
              <Stack spacing={1.5}>
                <Stack direction="row" spacing={1.5} useFlexGap sx={{ flexWrap: "wrap" }}>
                  <TextField
                    size="small"
                    label="Id"
                    value={draft.id}
                    disabled={!draft.isNew}
                    onChange={(e) => set({ id: e.target.value.toLowerCase(), problems: null, outline: null })}
                    helperText={draft.isNew ? "e.g. webinar-5" : undefined}
                    sx={{ width: 180 }}
                  />
                  <TextField size="small" label="Name" value={draft.name} onChange={(e) => set({ name: e.target.value })} sx={{ width: 220 }} />
                  <TextField size="small" label="Use" value={draft.use} onChange={(e) => set({ use: e.target.value })} sx={{ flex: 1, minWidth: 280 }} />
                </Stack>
                <Stack direction="row" spacing={1.5} alignItems="center">
                  <Button size="small" variant="outlined" component="label">
                    {draft.isNew ? "Choose HTML" : "Replace HTML"}
                    <input hidden type="file" accept=".html,.htm,text/html" onChange={(e) => void chooseFile(e.target.files?.[0])} />
                  </Button>
                  <Typography variant="body2" color="text.secondary">
                    {draft.fileName || (draft.isNew ? "No file" : "Keeps the current HTML")}
                  </Typography>
                  <Box sx={{ flex: 1 }} />
                  <Button size="small" variant="outlined" disabled={!draft.html || !draft.id.trim() || busy} onClick={() => void check()}>
                    Check
                  </Button>
                </Stack>

                {draft.problems && draft.problems.length > 0 && (
                  <Alert severity="error">
                    {draft.problems.map((p) => (
                      <div key={p}>{p}</div>
                    ))}
                  </Alert>
                )}
                {draft.problems?.length === 0 && <Alert severity="success">Checks passed.</Alert>}
                {draft.preview && (
                  <Box sx={{ border: 1, borderColor: "divider", borderRadius: 1, overflow: "hidden" }}>
                    <iframe title="Preview" srcDoc={draft.preview} sandbox="" style={{ width: "100%", height: 560, border: 0, display: "block" }} />
                  </Box>
                )}

                <Stack direction="row" spacing={1.5} alignItems="center">
                  <TextField size="small" label="Note" value={draft.note} onChange={(e) => set({ note: e.target.value })} sx={{ flex: 1 }} />
                  <Button size="small" variant="contained" disabled={!canPublish || busy} onClick={() => void publish()}>
                    Publish
                  </Button>
                  <Button size="small" onClick={() => setDraft(null)}>
                    Cancel
                  </Button>
                </Stack>
              </Stack>
            </CardContent>
          </Card>
        )}

        <Card variant="outlined">
          <CardContent>
            <Stack direction="row" alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="subtitle1" sx={{ flex: 1 }}>
                Versions
              </Typography>
              <Button size="small" variant="outlined" component="label" disabled={busy}>
                Import
                <input ref={importRef} hidden type="file" accept=".json,application/json" onChange={(e) => void doImport(e.target.files?.[0])} />
              </Button>
            </Stack>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Version</TableCell>
                    <TableCell>Note</TableCell>
                    <TableCell>Templates</TableCell>
                    <TableCell>By</TableCell>
                    <TableCell>Created</TableCell>
                    <TableCell />
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(versions.data ?? []).map((v) => (
                    <TableRow key={v.version}>
                      <TableCell>{v.version}</TableCell>
                      <TableCell>{v.note}</TableCell>
                      <TableCell>{v.templates.length}</TableCell>
                      <TableCell>{v.created_by_email ?? "Seed"}</TableCell>
                      <TableCell>{when(v.created_at)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                        {v.active ? (
                          <Chip size="small" color="success" label="Active" sx={{ mr: 1 }} />
                        ) : (
                          <Button size="small" disabled={busy} onClick={() => void makeActive(v.version)}>
                            Make active
                          </Button>
                        )}
                        <Button size="small" onClick={() => void doExport(v.version)}>
                          Export
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </CardContent>
        </Card>
      </Stack>
    </MarketingOpsShell>
  );
}
