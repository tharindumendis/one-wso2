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

// The AI tools the server offers this person (GET /api/ai/tools): their names and
// modes, and the models to choose from. The chat reads the models; pages such as AI
// Usage read the names, so no page keeps its own list of tools.

import { useQuery } from "@tanstack/react-query";
import { authedGet } from "@api/http";
import { useAccessToken } from "@hooks/useAccessToken";

/** a model the person may choose (the server's AI_CHAT_MODELS) */
export interface ChatModel {
  id: string;
  name: string;
}

export interface AiToolInfo {
  id: string;
  name: string;
  attachments: string[];
  modes: { id: string; name: string; max_images: number }[];
}

export interface AiToolsList {
  tools: AiToolInfo[];
  models: ChatModel[];
  default_model: string | null;
}

/** GET {base}/tools, e.g. base = marketingOpsServiceUrls.aiChat */
export function useAiTools(base: string) {
  const getAccessToken = useAccessToken();
  return useQuery({
    queryKey: ["ai-tools", base],
    queryFn: async () => authedGet<AiToolsList>(`${base}/tools`, await getAccessToken()),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** a tool's name ("Email Builder"), or with a mode that mode's name ("Edit"); the id when unknown */
export function aiToolLabel(list: AiToolsList | undefined, tool: string, mode?: string | null): string {
  const t = list?.tools.find((x) => x.id === tool);
  if (!mode) return t?.name ?? tool;
  return t?.modes.find((m) => m.id === mode)?.name ?? mode;
}
