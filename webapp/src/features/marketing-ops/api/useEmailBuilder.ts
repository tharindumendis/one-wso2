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

// Design Studio → Email Builder data: team templates (everyone opens them; only
// admins save, update and delete) and header/footer pairs (everyone uses; only the owner edits; anyone
// duplicates). All routes are gated on the designstudio capability server-side.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAsgardeo } from "@asgardeo/react";
import { authedDelete, authedGet, authedPost, authedPut, HttpError } from "@api/http";
import { httpRetry } from "@api/errors";
import { useAccessToken } from "@hooks/useAccessToken";
import { isMarketingOpsBackendConfigured, marketingOpsServiceUrls as urls } from "@config/apiConfig";
import type { Compact } from "../design-studio/email-builder/engine/engine";

export interface EmailTemplateSummary {
  id: string;
  name: string;
  description: string;
  base: string | null;
  created_by_email: string | null;
  updated_by_email: string | null;
  updated_at: string;
}

export interface EmailTemplate extends EmailTemplateSummary {
  email: Compact;
}

export interface PairHeader {
  voHide?: boolean | null;
  voLabel?: string | null;
}

export interface PairFooter {
  foot: Record<string, string>;
}

export interface HeaderFooterPair {
  id: string;
  name: string;
  header: PairHeader;
  footer: PairFooter;
  copied_from: string | null;
  created_by_email: string;
  updated_by_email: string | null;
  updated_at: string;
  /** the caller owns it (may edit or delete it) */
  mine: boolean;
}

const KEY = {
  templates: ["marketing-ops", "email-builder", "templates"] as const,
  pairs: ["marketing-ops", "email-builder", "header-footers"] as const,
};

function useBase() {
  const { isSignedIn } = useAsgardeo();
  const getAccessToken = useAccessToken();
  const ready = isSignedIn && isMarketingOpsBackendConfigured();
  return { getAccessToken, ready };
}

/** The API's `{detail: {message}}` or `{message}` text, else a status line. */
export function emailBuilderError(err: unknown): string {
  if (err instanceof HttpError) {
    try {
      const body = JSON.parse(err.responseBody) as { message?: string; detail?: unknown };
      if (typeof body.message === "string") return body.message;
      const d = body.detail as { message?: string } | { msg?: string }[] | undefined;
      if (d && !Array.isArray(d) && typeof d.message === "string") return d.message;
      if (Array.isArray(d) && d[0]?.msg) return String(d[0].msg).replace(/^Value error, /, "");
    } catch {
      // not JSON
    }
    return `Something went wrong (HTTP ${err.status}).`;
  }
  return err instanceof Error ? err.message : "Something went wrong.";
}

// ---- templates -------------------------------------------------------------------------

export function useEmailTemplates() {
  const { getAccessToken, ready } = useBase();
  return useQuery<EmailTemplateSummary[]>({
    queryKey: KEY.templates,
    enabled: ready,
    queryFn: async () =>
      (await authedGet<{ templates: EmailTemplateSummary[] }>(urls.emailBuilderTemplates, await getAccessToken()))
        .templates,
    retry: httpRetry,
  });
}

export function useFetchTemplate() {
  const { getAccessToken } = useBase();
  const qc = useQueryClient();
  return (id: string) =>
    qc.fetchQuery<EmailTemplate>({
      queryKey: [...KEY.templates, id],
      queryFn: async () => authedGet<EmailTemplate>(urls.emailBuilderTemplate(id), await getAccessToken()),
      staleTime: 0,
    });
}

export function useSaveTemplate() {
  const { getAccessToken } = useBase();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (t: { id?: string; name: string; description: string; email: Compact }) => {
      const body = { name: t.name, description: t.description, email: t.email };
      const token = await getAccessToken();
      return (t.id
        ? await authedPut<EmailTemplate>(urls.emailBuilderTemplate(t.id), token, body)
        : await authedPost<EmailTemplate>(urls.emailBuilderTemplates, token, body)) as EmailTemplate;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY.templates }),
  });
}

export function useDeleteTemplate() {
  const { getAccessToken } = useBase();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => authedDelete(urls.emailBuilderTemplate(id), await getAccessToken()),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY.templates }),
  });
}

// ---- header/footer pairs ---------------------------------------------------------------

export function useHeaderFooters() {
  const { getAccessToken, ready } = useBase();
  return useQuery<HeaderFooterPair[]>({
    queryKey: KEY.pairs,
    enabled: ready,
    queryFn: async () =>
      (await authedGet<{ pairs: HeaderFooterPair[] }>(urls.emailBuilderPairs, await getAccessToken())).pairs,
    retry: httpRetry,
  });
}

export function useSavePair() {
  const { getAccessToken } = useBase();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: { id?: string; name: string; header: PairHeader; footer: PairFooter }) => {
      const body = { name: p.name, header: p.header, footer: p.footer };
      const token = await getAccessToken();
      return (p.id
        ? await authedPut<HeaderFooterPair>(urls.emailBuilderPair(p.id), token, body)
        : await authedPost<HeaderFooterPair>(urls.emailBuilderPairs, token, body)) as HeaderFooterPair;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY.pairs }),
  });
}

export function useDuplicatePair() {
  const { getAccessToken } = useBase();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      (await authedPost<HeaderFooterPair>(`${urls.emailBuilderPair(id)}/duplicate`, await getAccessToken(), {})) as HeaderFooterPair,
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY.pairs }),
  });
}

export function useDeletePair() {
  const { getAccessToken } = useBase();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => authedDelete(urls.emailBuilderPair(id), await getAccessToken()),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY.pairs }),
  });
}
