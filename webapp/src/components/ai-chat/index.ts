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

// The shared AI chat. Backend side: marketing-ops backend/shared/ai_chat. A tool mounts
// `make_chat_router(profile)` there, and here writes an AiToolDef and puts its work area
// in <AiWorkspace> (the work's undo history comes from useWorkHistory).

export {
  AiWorkspace,
  type AiStateAdapter,
  type AiToolDef,
  type AiToolFiles,
  type AiWorkspaceProps,
  type ApplyResult,
  type Prepared,
  type SendRequest,
  type WorkTarget,
} from "./AiWorkspace";
export { useWorkHistory, type ChangeOptions, type WorkHistory } from "./useWorkHistory";
export { readImage, type WorkImage } from "./images";
export { applyChange, ChangeError, diffPaths, type Applied, type Change, type Step } from "./changes";
export { AiChat, type AiChatProps } from "./AiChat";
export { useAiChat, type AiChatState, type UseAiChatOptions } from "./useAiChat";
export { aiToolLabel, useAiTools, type AiToolInfo, type AiToolsList, type ChatModel } from "./useAiTools";
export { default as Markdown } from "./Markdown";
export { parseFrames, readChatStream } from "./sse";
export type * from "./types";
