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

import type { ChatImage } from "./types";

/** An image attached in the composer: what is sent, plus its file name. */
export type WorkImage = ChatImage & { name: string };

/** Read an image at most 1568px on its longer side (what Claude looks at), as JPEG base64. */
export async function readImage(f: File): Promise<WorkImage> {
  const url = await new Promise<string>((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => no(r.error);
    r.readAsDataURL(f);
  });
  const im = new Image();
  im.src = url;
  await im.decode();
  const k = Math.min(1, 1568 / Math.max(im.naturalWidth || 1, im.naturalHeight || 1));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round((im.naturalWidth || 800) * k));
  c.height = Math.max(1, Math.round((im.naturalHeight || 600) * k));
  const x = c.getContext("2d")!;
  x.fillStyle = "#FFFFFF";
  x.fillRect(0, 0, c.width, c.height);
  x.drawImage(im, 0, 0, c.width, c.height);
  const out = c.toDataURL("image/jpeg", 0.86);
  return { name: f.name || "image", url: out, media_type: "image/jpeg", data: out.split(",")[1] };
}
