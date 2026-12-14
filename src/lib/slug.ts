const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
const RANDOM_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 60)
    .replace(/-+$/g, "");
}

export function isValidSlug(slug: string): boolean {
  return SLUG_RE.test(slug);
}

export function slugValidationError(slug: string): string | null {
  if (!slug) return "Choose a link.";
  if (slug.length < 2) return "Use at least 2 characters.";
  if (slug.length > 60) return "Use at most 60 characters.";
  if (!SLUG_RE.test(slug)) {
    return "Use lowercase letters, numbers and dashes; start and end with a letter or number.";
  }
  return null;
}

function randomString(length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let output = "";
  for (let i = 0; i < length; i += 1) {
    output += RANDOM_ALPHABET[bytes[i]! % RANDOM_ALPHABET.length];
  }
  return output;
}

/**
 * A readable base derived from the share name plus a cryptographically random
 * suffix. The random suffix makes default links unguessable even when the share
 * name is public.
 */
export function generateShareSlug(name?: string): string {
  const base = slugify(name ?? "").slice(0, 36).replace(/-+$/g, "");
  const suffix = randomString(10);
  const candidate = base ? `${base}-${suffix}` : `drop-${suffix}`;
  return candidate.slice(0, 60).replace(/-+$/g, "");
}

/** Security-sensitive random slug used if someone wants a short custom link. */
export function secureRandomSlug(length = 14): string {
  return randomString(Math.min(Math.max(length, 10), 40));
}

export function suggestSlugFromName(name: string): string {
  const base = slugify(name);
  return base || `drop-${randomString(6)}`;
}
