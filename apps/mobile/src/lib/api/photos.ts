import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { api, invalidate } from './client';

/**
 * Report photos are stored as JPEG data URIs in the database (apps/api), shrunk first:
 *
 * - report_photos {uid}_{n}: the photo, longest side 1024 px.
 * - reports.thumbnail: a 240 px copy of the reporter's first photo, for lists and the map,
 *   so loading the report list doesn't download every full photo.
 */

/** Must stay under the size checks in apps/api/src/routes/reports.ts. */
export const MAX_PHOTO_CHARS = 900_000;
export const MAX_THUMBNAIL_CHARS = 60_000;

const PHOTO_SIDE = 1024;
const THUMBNAIL_SIDE = 240;

export type LocalPhoto = { uri: string; width?: number; height?: number };

/** The picker's size, or the decoded size when it reported 0 (so small photos aren't enlarged). */
async function sizeOf(photo: LocalPhoto): Promise<{ width: number; height: number }> {
  if (photo.width && photo.height) return { width: photo.width, height: photo.height };
  const probe = await ImageManipulator.manipulate(photo.uri).renderAsync();
  try {
    return { width: probe.width, height: probe.height };
  } finally {
    probe.release();
  }
}

/** Resizes so the longest side is at most `side`, then JPEG-encodes as a data URI under `maxChars`. */
async function encode(photo: LocalPhoto, side: number, maxChars: number): Promise<string> {
  const { width, height } = await sizeOf(photo);
  const context = ImageManipulator.manipulate(photo.uri);
  if (Math.max(width, height) > side) {
    context.resize(width >= height ? { width: side } : { height: side });
  }
  const image = await context.renderAsync();
  try {
    // Lower the quality until it fits; a busy 1024 px photo is usually 150–400 KB at 0.6.
    for (const compress of [0.6, 0.45, 0.3, 0.2]) {
      const { base64 } = await image.saveAsync({ format: SaveFormat.JPEG, compress, base64: true });
      const dataUri = `data:image/jpeg;base64,${base64 ?? ''}`;
      if (base64 && dataUri.length <= maxChars) return dataUri;
    }
  } finally {
    image.release();
  }
  throw new Error('The photo is too large to save, even after shrinking it.');
}

export const encodePhoto = (photo: LocalPhoto) => encode(photo, PHOTO_SIDE, MAX_PHOTO_CHARS);
export const encodeThumbnail = (photo: LocalPhoto) =>
  encode(photo, THUMBNAIL_SIDE, MAX_THUMBNAIL_CHARS);

/**
 * Saves the user's photos on a report as {uid}_0..{uid}_2, all or none. Call it after the user
 * is a supporter of the report (they filed or joined it); the API checks that, and refuses a
 * second set ('permission-denied').
 */
export async function savePhotos(reportId: string, photos: LocalPhoto[]) {
  if (photos.length === 0) return;
  const encoded = await Promise.all(photos.map(encodePhoto));
  await api('POST', `/reports/${encodeURIComponent(reportId)}/photos`, {
    body: { photos: encoded },
  });
}

/** Puts a small copy of the reporter's first photo on the report, for lists and the map. */
export async function saveThumbnail(reportId: string, photo: LocalPhoto) {
  const thumbnail = await encodeThumbnail(photo);
  await api('PUT', `/reports/${encodeURIComponent(reportId)}/thumbnail`, { body: { thumbnail } });
  invalidate();
}
