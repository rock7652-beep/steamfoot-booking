// No natural-language intent parsing. Only explicit protocol controls are consumed.
export const prefix = "連結管理者";
export const switchCommand = "切換門市";
export const statusCommand = "管理者身分";

export function parseControl(raw: string) {
  const text = raw.trim();
  if (text.startsWith(prefix)) {
    const token = text.slice(prefix.length).trim();
    return { kind: "pair", token: /^[a-f0-9]{32}$/.test(token) ? token : null } as const;
  }
  if (text === statusCommand || text === switchCommand || text.startsWith(switchCommand + " "))
    return { kind: "store", target: text === statusCommand ? null : text.slice(switchCommand.length).trim() } as const;
  return null;
}

export function resolveSelection<T extends {id:string; name:string}>(stores: T[], selected: string | null, target?: string | null) {
  if (target) {
    const matches = stores.filter(s => s.name === target);
    return matches.length === 1 ? matches[0] : null;
  }
  if (stores.length === 1) return stores[0];
  return stores.find(s => s.id === selected) ?? null;
}

export function managerAllowed(role: string, grant: boolean) {
  return role === "OWNER" || (role === "MANAGER" && grant);
}
