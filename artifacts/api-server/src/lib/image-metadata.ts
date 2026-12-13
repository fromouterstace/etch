const JPEG_SOI_0 = 0xff;
const JPEG_SOI_1 = 0xd8;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const JPEG_STRIP_MARKERS = new Set([
  0xe1, // APP1 (EXIF, XMP)
  0xe2, // APP2 (EXIF extensions / FlashPix)
  0xec, // APP12 (Ducky / Picture Info)
  0xed, // APP13 (IPTC / Photoshop)
  0xee, // APP14 (Adobe metadata)
  0xfe, // COM (JPEG comment)
]);

const PNG_STRIP_CHUNKS = new Set([
  "eXIf",
  "tEXt",
  "zTXt",
  "iTXt",
  "tIME",
  "pHYs",
]);

const WEBP_STRIP_CHUNKS = new Set(["EXIF", "XMP "]);

function isStandaloneJpegMarker(marker: number): boolean {
  return (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01;
}

function advancePastJpegFillBytes(buf: Buffer, start: number): number {
  let pos = start;
  while (pos < buf.length && buf[pos] === 0xff) pos += 1;
  return pos;
}

type JpegStep =
  | { kind: "invalid" }
  | { kind: "done"; tail?: Buffer }
  | { kind: "keep"; bytes: Buffer; next: number }
  | { kind: "strip"; next: number };

function readNextJpegSegment(buf: Buffer, start: number): JpegStep {
  if (buf[start] !== 0xff) return { kind: "invalid" };
  const markerPos = advancePastJpegFillBytes(buf, start);
  if (markerPos >= buf.length) return { kind: "done" };
  const marker = buf[markerPos]!;
  const bodyStart = markerPos + 1;

  if (marker === 0xda || marker === 0xd9) {
    return { kind: "done", tail: buf.subarray(markerPos - 1) };
  }
  if (isStandaloneJpegMarker(marker)) {
    return { kind: "keep", bytes: Buffer.from([0xff, marker]), next: bodyStart };
  }
  if (bodyStart + 2 > buf.length) return { kind: "invalid" };
  const segLen = buf.readUInt16BE(bodyStart);
  if (segLen < 2 || bodyStart + segLen > buf.length) return { kind: "invalid" };

  if (JPEG_STRIP_MARKERS.has(marker)) {
    return { kind: "strip", next: bodyStart + segLen };
  }
  return {
    kind: "keep",
    bytes: Buffer.concat([Buffer.from([0xff, marker]), buf.subarray(bodyStart, bodyStart + segLen)]),
    next: bodyStart + segLen,
  };
}

function stripJpegMetadata(buf: Buffer): Buffer {
  if (buf.length < 4 || buf[0] !== JPEG_SOI_0 || buf[1] !== JPEG_SOI_1) return buf;
  const parts: Buffer[] = [buf.subarray(0, 2)];
  let offset = 2;
  let removed = false;

  while (offset + 1 < buf.length) {
    const step = readNextJpegSegment(buf, offset);
    if (step.kind === "invalid") return buf;
    if (step.kind === "done") {
      if (step.tail) parts.push(step.tail);
      break;
    }
    if (step.kind === "strip") {
      removed = true;
    } else {
      parts.push(step.bytes);
    }
    offset = step.next;
  }

  return removed ? Buffer.concat(parts) : buf;
}

function stripPngMetadata(buf: Buffer): Buffer {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return buf;
  const parts: Buffer[] = [buf.subarray(0, 8)];
  let offset = 8;
  let removed = false;

  while (offset + 12 <= buf.length) {
    const dataLen = buf.readUInt32BE(offset);
    const totalLen = 12 + dataLen;
    if (offset + totalLen > buf.length) return buf;
    const chunkType = buf.subarray(offset + 4, offset + 8).toString("ascii");
    if (PNG_STRIP_CHUNKS.has(chunkType)) {
      removed = true;
    } else {
      parts.push(buf.subarray(offset, offset + totalLen));
    }
    offset += totalLen;
    if (chunkType === "IEND") break;
  }

  return removed ? Buffer.concat(parts) : buf;
}

function stripWebpMetadata(buf: Buffer): Buffer {
  if (
    buf.length < 12 ||
    buf.subarray(0, 4).toString("ascii") !== "RIFF" ||
    buf.subarray(8, 12).toString("ascii") !== "WEBP"
  ) {
    return buf;
  }
  const chunks: Buffer[] = [];
  let offset = 12;
  let removed = false;

  while (offset + 8 <= buf.length) {
    const fourCc = buf.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = buf.readUInt32LE(offset + 4);
    const paddedSize = chunkSize + (chunkSize % 2);
    const totalLen = 8 + paddedSize;
    if (offset + 8 + chunkSize > buf.length) return buf;

    if (WEBP_STRIP_CHUNKS.has(fourCc)) {
      removed = true;
    } else {
      const slice = Buffer.from(buf.subarray(offset, Math.min(offset + totalLen, buf.length)));
      if (fourCc === "VP8X" && slice.length >= 12) {
        // Clear EXIF (bit 3 = 0x08) and XMP (bit 2 = 0x04) flags in VP8X header
        slice[8] = slice[8]! & ~0x0c;
      }
      chunks.push(slice);
    }
    offset += totalLen;
  }

  if (!removed) return buf;
  const payload = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(4 + payload.length, 4);
  header.write("WEBP", 8, "ascii");
  return Buffer.concat([header, payload]);
}

/**
 * Losslessly strips EXIF, XMP, IPTC, comments, and ancillary text metadata
 * from JPEG, PNG, and WEBP image buffers without re-encoding pixel data.
 */
export function stripImageMetadata(buf: Buffer, mimeType: string): { bytes: Buffer; stripped: boolean } {
  const mime = mimeType.trim().toLowerCase();
  let result = buf;
  if (mime === "image/jpeg" || mime === "image/jpg") {
    result = stripJpegMetadata(buf);
  } else if (mime === "image/png") {
    result = stripPngMetadata(buf);
  } else if (mime === "image/webp") {
    result = stripWebpMetadata(buf);
  }
  return { bytes: result, stripped: result !== buf };
}
