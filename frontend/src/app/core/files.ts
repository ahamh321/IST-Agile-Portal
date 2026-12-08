/** Hands a file to the browser to save, as a download link does. */
export function saveFile(data: Uint8Array<ArrayBuffer>, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  // A file only ever downloads: nothing opens with access to this page.
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  // The browser may still be reading the file after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** The bytes in a `data:…;base64,…` URL. */
export function dataUrlBytes(dataUrl: string): Uint8Array<ArrayBuffer> {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

/** A file the user picked, as a data URL (base64). */
export function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('The file could not be read.'));
    reader.readAsDataURL(file);
  });
}
