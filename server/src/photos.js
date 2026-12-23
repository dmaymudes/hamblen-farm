// The family's photos. They live in a private Google Drive folder shared with the service account, never in the public repository.
import { accessToken } from "./google.js";
import { Problem } from "./problem.js";

const LIST_MS = 60_000; // also well inside the few hours that Drive's picture links last
const SIZES = { small: 900, large: 1800 }; // the longest side, in pixels

let listed = null; // { photos, expires }

async function readFolder(env) {
  if (listed && listed.expires > Date.now()) return listed.photos;
  const query = new URLSearchParams({
    q: `'${env.PHOTOS_FOLDER_ID}' in parents and mimeType contains 'image/' and trashed = false`,
    fields: "files(id,name,description,thumbnailLink)", orderBy: "createdTime", pageSize: "200"
  });
  const response = await fetch("https://www.googleapis.com/drive/v3/files?" + query, { headers: { Authorization: "Bearer " + await accessToken(env) } });
  if (!response.ok) {
    const detail = await response.text();
    if (/SERVICE_DISABLED|accessNotConfigured/.test(detail)) throw new Problem("drive-service-off", detail);
    throw new Problem(response.status === 404 ? "photos-folder-not-shared" : "drive-error-" + response.status, detail);
  }
  const photos = (await response.json()).files.filter(f => f.thumbnailLink); // a new upload has no picture link for a minute or so
  listed = { photos, expires: Date.now() + LIST_MS };
  return photos;
}

/** The photos to show, oldest upload first. The caption is the file's description in Drive, or else its name. */
export async function listPhotos(env) {
  return (await readFolder(env)).map(f => ({ id: f.id, caption: (f.description || f.name.replace(/\.[a-z]{3,4}$/i, "")).trim() }));
}

/**
 * One photo from the folder, or null if it isn't there. This sends Google's resized copy, not the file itself:
 * phones store the place a photo was taken inside the file.
 */
export async function readPhoto(env, id, size) {
  const photo = (await readFolder(env)).find(f => f.id === id);
  if (!photo || !Object.hasOwn(SIZES, size)) return null;
  const picture = await fetch(photo.thumbnailLink.replace(/=s\d+$/, "") + "=s" + SIZES[size], { headers: { Authorization: "Bearer " + await accessToken(env) } });
  const type = picture.headers.get("Content-Type") || "";
  if (!picture.ok || !/^image\/(jpeg|png|webp|gif)$/.test(type)) throw new Problem("photo-error-" + picture.status, type);
  return new Response(picture.body, { headers: { "Content-Type": type, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" } });
}

export function forgetPhotos() { // for tests
  listed = null;
}
