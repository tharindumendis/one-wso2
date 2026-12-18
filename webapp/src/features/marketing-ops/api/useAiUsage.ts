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

// Marketing Admin → AI Usage: every Claude call Marketing Ops tools make
// (backend shared/ai_usage.py, admin-gated /api/ai-usage).

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useAsgardeo } from "@asgardeo/react";
import { authedGet } from "@api/http";
import { httpRetry } from "@api/errors";
import { useAccessToken } from "@hooks/useAccessToken";
import { isMarketingOpsBackendConfigured, marketingOpsServiceUrls as urls } from "@config/apiConfig";

export interface AiUsageRow {
  id: string;
  occurred_at: string;
  actor_email: string | null;
  feature: string;
  task: string | null;
  model: string | null;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_usd: number;
  duration_ms: number | null;
  outcome: string;
  detail: string | null;
}

export interface AiUsageTotal {
  key: string;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
}

export interface AiUsagePage {
  rows: AiUsageRow[];
  total_rows: number;
  page: number;
  per_page: number;
  totals: AiUsageTotal;
  by_user: AiUsageTotal[];
  by_feature: AiUsageTotal[];
  by_day: AiUsageTotal[];
  features: string[];
  retention_days: number;
}

export interface AiUsageFilters {
  email: string;
  feature: string;
  from: string;
  to: string;
  page: number;
  perPage: number;
}

export function useAiUsage(f: AiUsageFilters) {
  const { isSignedIn } = useAsgardeo();
  const getAccessToken = useAccessToken();
  return useQuery<AiUsagePage>({
    queryKey: ["marketing-ops", "ai-usage", f],
    enabled: isSignedIn && isMarketingOpsBackendConfigured(),
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const q = new URLSearchParams();
      if (f.email.trim()) q.set("email", f.email.trim());
      if (f.feature) q.set("feature", f.feature);
      if (f.from) q.set("from", f.from);
      if (f.to) q.set("to", f.to);
      q.set("page", String(f.page));
      q.set("per_page", String(f.perPage));
      return authedGet<AiUsagePage>(`${urls.aiUsage}?${q}`, await getAccessToken());
    },
    retry: httpRetry,
  });
}
