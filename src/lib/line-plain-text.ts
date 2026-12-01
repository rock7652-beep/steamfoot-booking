/** LINE shows plain text: drop Markdown emphasis and heading marks a model may add. */
export function lineText(text: string) {
  return text.replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/__([^_\n]+)__/g, "$1").replace(/^#{1,6}\s+/gm, "");
}
