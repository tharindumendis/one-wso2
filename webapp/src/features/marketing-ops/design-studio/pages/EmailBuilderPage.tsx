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

// Design Studio → Email Builder: Choreo Labs email templates edited on a canvas, with
// the shared AI chat. The editor is lazy-loaded so its engine, the 240 KB block
// library and pdf.js stay out of the main bundle.

import { lazy, Suspense } from "react";
import { CircularProgress, Stack, Typography } from "@wso2/oxygen-ui";
import { MARKETING_OPS_EYEBROW } from "@constants/marketingOpsApps";
import MarketingOpsShell from "../../components/MarketingOpsShell";

const EmailBuilderEditor = lazy(() =>
  import("../email-builder/EmailBuilderEditor").then((m) => ({ default: m.EmailBuilderEditor })),
);

export default function EmailBuilderPage() {
  return (
    <MarketingOpsShell eyebrow={MARKETING_OPS_EYEBROW.designStudio} title="Email Builder">
      <Suspense
        fallback={
          <Stack direction="row" spacing={1.25} sx={{ alignItems: "center", mt: 2 }}>
            <CircularProgress size={16} />
            <Typography variant="body2" color="text.secondary">
              Loading the editor…
            </Typography>
          </Stack>
        }
      >
        <EmailBuilderEditor />
      </Suspense>
    </MarketingOpsShell>
  );
}
