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

// Design Studio → Email Builder: the built-in template library, kept in versions in
// Marketing Ops (one is active). Everyone reads the active version; admins check,
// publish, switch, export and import versions (Marketing Admin → Email Library).

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAsgardeo } from "@asgardeo/react";
import { authedGet, authedPost } from "@api/http";
import { httpRetry } from "@api/errors";
import { useAccessToken } from "@hooks/useAccessToken";
import { isMarketingOpsBackendConfigured, marketingOpsServiceUrls as urls } from "@config/apiConfig";
import type { Compact, Lib } from "../design-studio/email-builder/engine/engine";

/** One template of a version: the designer's HTML, its names and the example the AI reads. */
export interface LibraryItem {
  id: string;
  name: string;
  use: string;
  /** omitted: keep the template's current HTML (a rename) */
  html?: string;
  outline?: Compact;
}

export interface LibraryVersion {
  version: number;
  note: string;
  active: boolean;
  created_by_email: string | null;
  created_at: string;
  activated_at: string | null;
  /** template ids, in dropdown order */
  templates: string[];
}

export interface LibraryExport {
  format: "email-library/1";
  version?: number;
  note: string;
  items: LibraryItem[];
}

/** {template id: what failed} */
export type LibraryProblems = Record<string, string[]>;

const KEY = {
  library: ["marketing-ops", "email-builder", "library"] as const,
  versions: ["marketing-ops", "email-builder", "library", "versions"] as const,
};

function useBase() {
  const { isSignedIn } = useAsgardeo();
  const getAccessToken = useAccessToken();
  return { getAccessToken, ready: isSignedIn && isMarketingOpsBackendConfigured() };
}

/** The active version. Read once per page: a version published meanwhile shows on the next load. */
export function useEmailLibrary() {
  const { getAccessToken, ready } = useBase();
  return useQuery<Lib>({
    queryKey: KEY.library,
    enabled: ready,
    queryFn: async () => authedGet<Lib>(urls.emailBuilderLibrary, await getAccessToken()),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: httpRetry,
  });
}

export function useLibraryVersions(enabled = true) {
  const { getAccessToken, ready } = useBase();
  return useQuery<LibraryVersion[]>({
    queryKey: KEY.versions,
    enabled: ready && enabled,
    queryFn: async () =>
      (await authedGet<{ versions: LibraryVersion[] }>(`${urls.emailBuilderLibrary}/versions`, await getAccessToken()))
        .versions,
    retry: httpRetry,
  });
}

/** Build the active library with this template in it, saving nothing. */
export function useCheckLibraryItem() {
  const { getAccessToken } = useBase();
  return useMutation({
    mutationFn: async (item: LibraryItem) =>
      (await authedPost<{ problems: LibraryProblems; library: Lib | null }>(
        `${urls.emailBuilderLibrary}/check`,
        await getAccessToken(),
        { item },
      ))!,
  });
}

function useLibraryWrite<T>(fn: (token: string, input: T) => Promise<{ version: number } | null>) {
  const { getAccessToken } = useBase();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: T) => (await fn(await getAccessToken(), input))!,
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY.library }),
  });
}

export function usePublishLibraryItem() {
  return useLibraryWrite((token, b: { base_version: number; note: string; item: LibraryItem }) =>
    authedPost<{ version: number }>(`${urls.emailBuilderLibrary}/versions`, token, b),
  );
}

export function useActivateLibraryVersion() {
  return useLibraryWrite((token, version: number) =>
    authedPost<{ version: number }>(`${urls.emailBuilderLibrary}/versions/${version}/activate`, token, {}),
  );
}

export function useImportLibrary() {
  return useLibraryWrite((token, file: LibraryExport) =>
    authedPost<{ version: number }>(`${urls.emailBuilderLibrary}/import`, token, file),
  );
}

export function useExportLibraryVersion() {
  const { getAccessToken } = useBase();
  return async (version: number) =>
    authedGet<LibraryExport>(`${urls.emailBuilderLibrary}/versions/${version}/export`, await getAccessToken());
}
