import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { stripImageMetadata } from "../lib/image-metadata.js";

describe("stripImageMetadata", () => {
  it("strips APP1 EXIF and COM segments from JPEG while preserving SOI, APP0, and SOS image data", () => {
    const soi = Buffer.from([0xff, 0xd8]);
    const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46]);
    const app1Exif = Buffer.from([0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
    const com = Buffer.from([0xff, 0xfe, 0x00, 0x05, 0x47, 0x50, 0x53]);
    const sosAndEoi = Buffer.from([0xff, 0xda, 0x00, 0x04, 0x11, 0x22, 0xaa, 0xbb, 0xff, 0xd9]);
    const input = Buffer.concat([soi, app0, app1Exif, com, sosAndEoi]);

    const { bytes, stripped } = stripImageMetadata(input, "image/jpeg");
    assert.equal(stripped, true);
    assert.deepEqual(bytes, Buffer.concat([soi, app0, sosAndEoi]));
  });

  it("strips tEXt and eXIf chunks from PNG while preserving IHDR, IDAT, and IEND", () => {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const makeChunk = (type: string, data: Buffer) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length, 0);
      return Buffer.concat([len, Buffer.from(type, "ascii"), data, Buffer.alloc(4)]);
    };
    const ihdr = makeChunk("IHDR", Buffer.alloc(13));
    const text = makeChunk("tEXt", Buffer.from("Author\0Secret"));
    const exif = makeChunk("eXIf", Buffer.from("ExifData"));
    const idat = makeChunk("IDAT", Buffer.from([1, 2, 3, 4]));
    const iend = makeChunk("IEND", Buffer.alloc(0));
    const input = Buffer.concat([sig, ihdr, text, exif, idat, iend]);

    const { bytes, stripped } = stripImageMetadata(input, "image/png");
    assert.equal(stripped, true);
    assert.deepEqual(bytes, Buffer.concat([sig, ihdr, idat, iend]));
  });

  it("strips EXIF chunk from WEBP and updates RIFF size", () => {
    const vp8 = Buffer.concat([Buffer.from("VP8 ", "ascii"), Buffer.from([4, 0, 0, 0]), Buffer.from([1, 2, 3, 4])]);
    const exif = Buffer.concat([Buffer.from("EXIF", "ascii"), Buffer.from([4, 0, 0, 0]), Buffer.from("GPS!")]);
    const payload = Buffer.concat([vp8, exif]);
    const header = Buffer.alloc(12);
    header.write("RIFF", 0, "ascii");
    header.writeUInt32LE(4 + payload.length, 4);
    header.write("WEBP", 8, "ascii");

    const { bytes, stripped } = stripImageMetadata(Buffer.concat([header, payload]), "image/webp");
    assert.equal(stripped, true);
    assert.equal(bytes.readUInt32LE(4), 4 + vp8.length);
    assert.equal(bytes.includes(Buffer.from("GPS!")), false);
  });
});
