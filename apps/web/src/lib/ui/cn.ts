/**
 * Class name composition.
 *
 * Deliberately dependency-free: `clsx` and `tailwind-merge` are not in the
 * pinned dependency set and the Integration Owner owns `package.json`. Only
 * join and filter are needed here, and every component states its variants as
 * complete class strings, so there is no conflicting-utility case to merge.
 */
export type ClassValue =
  | string
  | number
  | false
  | null
  | undefined
  | Record<string, boolean>;

export function cn(...values: ClassValue[]): string {
  const parts: string[] = [];

  for (const value of values) {
    if (!value) continue;

    if (typeof value === "string" || typeof value === "number") {
      parts.push(String(value));
      continue;
    }

    for (const [key, enabled] of Object.entries(value)) {
      if (enabled) parts.push(key);
    }
  }

  return parts.join(" ");
}
