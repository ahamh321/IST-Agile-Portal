/**
 * A picture the user picked, shrunk to fit `size` × `size` pixels (cropped to a centred square)
 * and saved as a JPEG data URL, so profile pictures stay a few dozen KB.
 */
export async function squarePicture(file: Blob, size: number): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const side = Math.min(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.min(size, side);
    canvas.height = canvas.width;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('This browser can’t resize pictures.');
    context.drawImage(
      bitmap,
      (bitmap.width - side) / 2,
      (bitmap.height - side) / 2,
      side,
      side,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    bitmap.close();
  }
}
