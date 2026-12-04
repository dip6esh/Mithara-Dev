import { supabase } from "./supabase";

export const MENU_IMAGE_BUCKET = "menu-images";
export const MAX_MENU_IMAGE_BYTES = 5 * 1024 * 1024;

const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };

export const extOf = (name: string) => (name.split(".").pop() ?? "").toLowerCase();
export const isImageFile = (name: string) => extOf(name) in TYPES;

/** Uploads one photo to the public menu-images bucket and returns the address the website can show. */
export async function uploadMenuImage(file: File, folder: string, baseName: string): Promise<string> {
  const ext = extOf(file.name);
  if (!(ext in TYPES)) throw new Error(`"${file.name}" is not a photo (use JPG, PNG or WebP).`);
  if (file.size > MAX_MENU_IMAGE_BYTES) {
    throw new Error(`"${file.name}" is ${(file.size / 1048576).toFixed(1)} MB. Photos must be under 5 MB.`);
  }
  const safe = baseName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "") || "item";
  // A new name every time, so a replaced photo is never shown from an old cached copy.
  const path = `${folder}/${safe}-${Date.now().toString(36)}.${ext === "jpeg" ? "jpg" : ext}`;
  const { error } = await supabase.storage.from(MENU_IMAGE_BUCKET).upload(path, file, {
    contentType: TYPES[ext],
    cacheControl: "31536000",
    upsert: false,
  });
  if (error) {
    const hint = /bucket not found|not found/i.test(error.message) ? " Run migration 030 in Supabase first." : "";
    throw new Error(`${error.message}${hint}`);
  }
  return supabase.storage.from(MENU_IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
}

const PUBLIC_PREFIX = `/storage/v1/object/public/${MENU_IMAGE_BUCKET}/`;

/** The storage path of a photo in our bucket, or null for anything else (other websites, built-in images). */
export function menuImagePath(url: string | null | undefined): string | null {
  if (!url) return null;
  const i = url.indexOf(PUBLIC_PREFIX);
  if (i < 0) return null;
  try {
    return decodeURIComponent(url.slice(i + PUBLIC_PREFIX.length).split("?")[0]);
  } catch {
    return null;
  }
}

/**
 * Removes photo files from storage, but only ones in our bucket that no item or variant still uses.
 * If it cannot check what is in use, it removes nothing. Returns how many files were removed.
 */
export async function removeUnusedMenuImages(urls: (string | null | undefined)[]): Promise<number> {
  const unique = [...new Set(urls.filter((u): u is string => !!u))].filter((u) => menuImagePath(u));
  if (unique.length === 0) return 0;
  const { data, error } = await supabase.rpc("menu_photos_in_use", { p_urls: unique });
  if (error) return 0;
  const inUse = new Set((data as string[] | null) ?? []);
  const paths = unique.filter((u) => !inUse.has(u)).map((u) => menuImagePath(u)!);
  if (paths.length === 0) return 0;
  const { error: rmErr } = await supabase.storage.from(MENU_IMAGE_BUCKET).remove(paths);
  return rmErr ? 0 : paths.length;
}
