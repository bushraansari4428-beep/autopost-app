/**
 * Losslessly strips EXIF/XMP/comment metadata chunks from JPEG and PNG buffers
 * without external binary dependencies or image re-encoding quality loss.
 */
export function stripImageMetadata(buffer: Buffer, mimeType?: string): Buffer {
  if (!buffer || buffer.length < 16) return buffer;

  // JPEG: starts with FF D8
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    return stripJpegMetadata(buffer);
  }

  // PNG: starts with 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return stripPngMetadata(buffer);
  }

  // WebP / GIF / others: return untouched so pixel stream stays valid
  void mimeType;
  return buffer;
}

function stripJpegMetadata(buf: Buffer): Buffer {
  try {
    const chunks: Buffer[] = [buf.subarray(0, 2)]; // SOI (FF D8)
    let offset = 2;

    while (offset < buf.length) {
      if (buf[offset] !== 0xff) {
        // Unexpected marker alignment; return original buffer safely
        return buf;
      }

      // Skip fill bytes (FF FF ...)
      while (offset < buf.length && buf[offset] === 0xff) {
        offset++;
      }
      if (offset >= buf.length) break;

      const marker = buf[offset];
      offset++;

      // Standalone markers without length (RST0-7, TEM, SOI, EOI)
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        chunks.push(Buffer.from([0xff, marker]));
        if (marker === 0xd9) break; // EOI
        continue;
      }

      // Start of Scan (FF DA): copy remainder of compressed entropy stream through EOI
      if (marker === 0xda) {
        chunks.push(Buffer.from([0xff, marker]));
        chunks.push(buf.subarray(offset));
        return Buffer.concat(chunks);
      }

      if (offset + 2 > buf.length) return buf;
      const segLen = buf.readUInt16BE(offset);
      if (segLen < 2 || offset + segLen > buf.length) return buf;

      // Drop APP1 (EXIF/XMP), APP3..APP15, and COM (0xFE). Keep APP0 (JFIF) & APP2 (ICC).
      const isStrippableMeta =
        marker === 0xe1 ||
        (marker >= 0xe3 && marker <= 0xef) ||
        marker === 0xfe;

      if (!isStrippableMeta) {
        chunks.push(Buffer.from([0xff, marker]));
        chunks.push(buf.subarray(offset, offset + segLen));
      }

      offset += segLen;
    }

    return Buffer.concat(chunks);
  } catch {
    return buf;
  }
}

function stripPngMetadata(buf: Buffer): Buffer {
  try {
    const strippableTypes = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
    const chunks: Buffer[] = [buf.subarray(0, 8)];
    let offset = 8;

    while (offset + 12 <= buf.length) {
      const length = buf.readUInt32BE(offset);
      const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
      const totalChunkLen = 12 + length;

      if (offset + totalChunkLen > buf.length) {
        return buf;
      }

      if (!strippableTypes.has(type)) {
        chunks.push(buf.subarray(offset, offset + totalChunkLen));
      }

      offset += totalChunkLen;
      if (type === 'IEND') {
        return Buffer.concat(chunks);
      }
    }

    return buf;
  } catch {
    return buf;
  }
}
