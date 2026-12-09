// TENTATIVE: design images for version frames are kept in this browser only (IndexedDB) and shown
// through blob: URLs, which needs `img-src 'self' blob:` in the CSP (web/src/server.mjs). When the Hub
// can serve design images from the repo or storage, swap saveImage/loadImage for API calls.
const DB = 'hub-board-images';
const STORE = 'images';
export const MAX_SIDE = 1600;
export const MAX_BYTES = 8 * 1024 * 1024;

/** Frame size that shows a picture whole: a wider frame for landscape shots, a title row on top. */
export function frameSizeFor(img: { w: number; h: number }): { w: number; h: number } {
  const w = img.w >= img.h ? 460 : 300;
  return { w, h: Math.round(64 + (w - 36) * (img.h / Math.max(img.w, 1))) };
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = run(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Largest size that fits in MAX_SIDE x MAX_SIDE without changing the aspect ratio. */
export function fitSide(w: number, h: number, max = MAX_SIDE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h, 1));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** Shrinks big pictures before keeping them, so a few screenshots do not fill the browser's storage. */
/** Returns the picture's size when the browser could read it. */
export async function saveImage(id: string, file: File): Promise<{ w: number; h: number } | null> {
  if (!file.type.startsWith('image/')) throw new Error('只能放圖片檔');
  if (file.size > MAX_BYTES * 4) throw new Error('圖片太大了，請先縮小再放');
  let blob: Blob = file;
  let dims: { w: number; h: number } | null = null;
  try {
    const bmp = await createImageBitmap(file);
    const size = fitSide(bmp.width, bmp.height);
    dims = { w: bmp.width, h: bmp.height };
    if (size.w < bmp.width || file.size > MAX_BYTES) {
      const canvas = new OffscreenCanvas(size.w, size.h);
      canvas.getContext('2d')!.drawImage(bmp, 0, 0, size.w, size.h);
      blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.9 });
    }
  } catch {
    // not decodable here (e.g. SVG): keep the file as is
  }
  if (blob.size > MAX_BYTES) throw new Error('圖片太大了，請先縮小再放');
  await tx('readwrite', (s) => s.put(blob, id));
  return dims;
}

export const loadImage = (id: string) => tx<Blob | undefined>('readonly', (s) => s.get(id) as IDBRequest<Blob | undefined>);
export const deleteImage = (id: string) => tx('readwrite', (s) => s.delete(id));
