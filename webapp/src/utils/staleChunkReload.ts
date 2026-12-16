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

// After a deploy, a tab opened before it still asks for the old build's chunks
// ("exceljs.min-<old hash>.js"). They are gone, the server answers with the HTML page, and
// the import fails: "Failed to fetch dynamically imported module". Vite reports that as
// `vite:preloadError`; reloading picks up the new build.
//
// Once per ten seconds at most: if the chunk is still missing straight after a reload,
// the error shows as before rather than the page reloading forever. Without session
// storage there is no way to tell, so it doesn't reload at all. Nor while a page holds
// edits a reload would lose (holdStaleChunkReload): the error shows, and the person
// decides when to reload.
//
// Only a reload cancels the event, so Vite doesn't also surface the error the moment
// before the page goes.

const KEY = "one-app:stale-chunk-reload";
const WINDOW_MS = 10_000;

let holds = 0;

/** No automatic reload until the returned release is called. */
export function holdStaleChunkReload(): () => void {
  holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
  };
}

type Win = Pick<Window, "addEventListener" | "sessionStorage"> & { location: Pick<Location, "reload"> };

export function reloadOnStaleChunk(win: Win = window, now: () => number = Date.now): void {
  win.addEventListener("vite:preloadError", (event) => {
    if (holds > 0) return;
    try {
      const last = Number(win.sessionStorage.getItem(KEY)) || 0;
      if (now() - last < WINDOW_MS) return;
      win.sessionStorage.setItem(KEY, String(now()));
    } catch {
      return;
    }
    event.preventDefault();
    win.location.reload();
  });
}
