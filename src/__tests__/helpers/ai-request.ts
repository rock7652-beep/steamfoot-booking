/**
 * Reads a shared AI core request (brand-ai-provider) the way the model sees it: the rules are developer messages,
 * the stable knowledge and this turn's data are user messages (stable first, dynamic last, for prompt caching).
 * Tests use these instead of depending on the message layout.
 */
type Message = { role?: string; type?: string; content?: unknown };
type Body = { input?: Message[] };

const text = (content: unknown): string =>
  typeof content === "string" ? content
    : Array.isArray(content) ? content.map((part) => (part as { text?: string }).text ?? "").join("") : "";

const parse = (body: unknown): Body => (typeof body === "string" ? JSON.parse(body) : body) as Body;

/** All developer text (the rules and, on a repair, the repair note). */
export function aiRequestInstructions(body: unknown): string {
  return (parse(body).input ?? []).filter((m) => m.role === "developer").map((m) => text(m.content)).join("\n");
}

/** The user messages merged into one object: approvedKnowledge (stable, then this turn's) and the turn's fields. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function aiRequestData(body: unknown): Record<string, any> & { approvedKnowledge: { id: string; title: string; text: string }[] } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const merged: Record<string, any> & { approvedKnowledge: { id: string; title: string; text: string }[] } = { approvedKnowledge: [] };
  for (const message of (parse(body).input ?? []).filter((m) => m.role === "user")) {
    let part: Record<string, unknown>;
    try { part = JSON.parse(text(message.content)); } catch { continue; }
    for (const [key, value] of Object.entries(part)) {
      if (key === "approvedKnowledge" && Array.isArray(value)) merged.approvedKnowledge = [...merged.approvedKnowledge, ...value];
      else merged[key] = value;
    }
  }
  return merged;
}

/** Everything the user messages carry, as one string (for contains checks). */
export const aiRequestText = (body: unknown) => (parse(body).input ?? []).filter((m) => m.role === "user").map((m) => text(m.content)).join("\n");

/**
 * Tools the model may call in this request: every described tool with tool_choice "auto", the allowed_tools list
 * when the request restricts it (the descriptions stay the same for the prompt cache), none with "none".
 */
export function aiCallableTools(body: unknown): string[] {
  const b = parse(body) as { tools?: { name: string }[]; tool_choice?: string | { type?: string; tools?: { name: string }[] } };
  const described = (b.tools ?? []).map((t) => t.name);
  if (b.tool_choice === "none") return [];
  if (b.tool_choice && typeof b.tool_choice === "object" && b.tool_choice.type === "allowed_tools") return (b.tool_choice.tools ?? []).map((t) => t.name);
  return described;
}
