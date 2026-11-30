// The Quick Step Guide markers Claude writes in its reply (see replyMarkers.ts
// for how markers are streamed out of the text):
//
//   [[guide:new|Turn on Obsidian Sync]]               start a new list (the current one is kept as replaced)
//   [[step:add|Open Settings with ⌘,|target=Settings]] add a step at the end
//   [[step:add after s2|Choose your vault]]            insert after a step
//   [[step:edit s2|Click "Sync" in the sidebar|target=Sync]]
//   [[step:remove s3]]
//   [[step:move s6 after s4]]                         reorder (or "move s6 first")
//
// Fields are separated by "|". `target=` is optional; `target=none` clears it.
// Step IDs come from the bridge and are shown to Claude with the current list
// on every turn, so Claude edits the user's version, never its own original.

export type GuideMarker =
  | { action: "new"; title: string }
  | { action: "add"; afterStepId: string | null; text: string; target: string | null }
  /** `target` undefined: leave it as it is; null: clear it. */
  | { action: "edit"; stepId: string; text: string | null; target: string | null | undefined }
  | { action: "remove"; stepId: string }
  /** afterStepId null: to the top of the list. */
  | { action: "move"; stepId: string; afterStepId: string | null };

export function parseGuideMarker(rawMarker: string): GuideMarker | null {
  if (!rawMarker.startsWith("[[") || !rawMarker.endsWith("]]")) return null;
  const inner = rawMarker.slice(2, -2);
  const colonIndex = inner.indexOf(":");
  if (colonIndex === -1) return null;
  const markerName = inner.slice(0, colonIndex).trim();
  const fields = inner
    .slice(colonIndex + 1)
    .split("|")
    .map((field) => field.trim());
  const head = fields[0] ?? "";

  // target=… may be any field after the head; the first other field is the text.
  let target: string | null | undefined;
  const textFields: string[] = [];
  for (const field of fields.slice(1)) {
    const targetMatch = /^target\s*=\s*(.*)$/i.exec(field);
    if (targetMatch) {
      const targetValue = targetMatch[1].trim();
      target = targetValue === "" || targetValue.toLowerCase() === "none" ? null : targetValue.slice(0, 60);
    } else if (field.length > 0) {
      textFields.push(field);
    }
  }
  const text = textFields.length > 0 ? textFields.join(" | ") : null;

  if (markerName === "guide") {
    if (head.toLowerCase() !== "new") return null;
    return { action: "new", title: (text ?? "Steps").slice(0, 80) };
  }
  if (markerName !== "step") return null;

  const addMatch = /^add(?:\s+after\s+(s\d+))?$/i.exec(head);
  if (addMatch) {
    if (!text) return null;
    return { action: "add", afterStepId: addMatch[1]?.toLowerCase() ?? null, text, target: target ?? null };
  }
  const editMatch = /^edit\s+(s\d+)$/i.exec(head);
  if (editMatch) {
    if (!text && target === undefined) return null;
    return { action: "edit", stepId: editMatch[1].toLowerCase(), text, target };
  }
  const removeMatch = /^remove\s+(s\d+)$/i.exec(head);
  if (removeMatch) return { action: "remove", stepId: removeMatch[1].toLowerCase() };
  const moveMatch = /^move\s+(s\d+)\s+(?:after\s+(s\d+)|(first|to\s+the\s+top))$/i.exec(head);
  if (moveMatch) return { action: "move", stepId: moveMatch[1].toLowerCase(), afterStepId: moveMatch[2]?.toLowerCase() ?? null };
  return null;
}
