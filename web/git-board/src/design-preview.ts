export async function designPreview(file) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 24 * 1024 * 1024) {
    throw new Error('請選擇 24 MiB 以內的 PNG、JPEG 或 WebP。');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const ratio = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.88, 0.78, 0.66, 0.52, 0.38]) {
      const image = canvas.toDataURL('image/jpeg', quality);
      if (image.length <= 512 * 1024) return image;
    }
    throw new Error('設計圖太大。請縮小圖片再匯入。');
  } finally {
    bitmap.close();
  }
}

const anchors = {
  top: [0.5, 0],
  right: [1, 0.5],
  bottom: [0.5, 1],
  left: [0, 0.5],
};
export const sides = Object.keys(anchors);
export function anchor(card, side?) {
  const [x, y] = anchors[side] ?? [0.5, 0.5];
  return { x: card.x + card.w * x, y: card.y + card.h * y };
}
export function nearestSide(card, point) {
  return sides.reduce((best, side) => {
    const next = anchor(card, side);
    const last = anchor(card, best);
    return Math.hypot(next.x - point.x, next.y - point.y) < Math.hypot(last.x - point.x, last.y - point.y) ? side : best;
  });
}
