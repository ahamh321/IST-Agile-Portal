/**
 * Reads an uncompressed (stored) .xlsx zip archive produced by buildXlsx() in tests.
 */
export function readXlsx(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const files = new Map<string, string>();
  let offset = 0;

  while (offset + 30 <= bytes.length) {
    const signature = view.getUint32(offset, true);
    if (signature !== 0x04034b50) break;
    const compression = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const path = decoder.decode(bytes.subarray(nameStart, nameStart + nameLen));
    const payload = bytes.subarray(dataStart, dataStart + compressedSize);
    if (compression !== 0) {
      throw new Error(`Unsupported compression ${compression} in test helper for ${path}`);
    }
    files.set(path, decoder.decode(payload));
    offset = dataStart + compressedSize;
  }

  return files;
}

export function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) {
    throw new Error('Malformed XML');
  }
  return doc;
}

export function xmlPart(files: ReadonlyMap<string, string>, path: string): Document {
  const xml = files.get(path);
  if (xml === undefined) throw new Error(`Missing part ${path}`);
  return parseXml(xml);
}
