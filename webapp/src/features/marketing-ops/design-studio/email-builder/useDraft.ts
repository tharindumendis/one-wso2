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

// A field that saves when it loses focus (or on Enter). While the person is typing in it,
// a change from elsewhere (Claude's change, undo) does not overwrite the draft: on blur the
// person's text is saved over it. Out of focus, the field shows the latest value.

import { useState } from "react";

export function useDraft(value: string, onCommit: (v: string) => void) {
  const [draft, setDraft] = useState(value);
  const [seen, setSeen] = useState(value);
  // true from the first keystroke until the field saves (blur, Enter)
  const [editing, setEditing] = useState(false);
  if (value !== seen) {
    // the value changed elsewhere: follow it, unless the person is typing here
    setSeen(value);
    if (!editing) setDraft(value);
  }
  const commit = () => {
    if (editing && draft !== value) onCommit(draft);
    setEditing(false);
  };
  return {
    value: draft,
    onChange: (v: string) => {
      setEditing(true);
      setDraft(v);
    },
    onBlur: commit,
    commit,
  };
}
