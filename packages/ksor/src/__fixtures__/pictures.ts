/**
 * Pictures the browser suites put in a record, made here rather than committed:
 * a heavy one is over a megabyte, and what makes it heavy is the point.
 */
import { crc32, deflateSync } from "node:zlib";

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

function u32(...values: readonly number[]): Buffer {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((value, at) => out.writeUInt32BE(value, at * 4));
  return out;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** `rows` is the raw scanlines, each led by its filter byte. */
function png(
  width: number,
  height: number,
  [depth, colour]: readonly [number, number],
  rows: Buffer,
  beforePixels: readonly Buffer[] = [],
): Buffer {
  return Buffer.concat([
    SIGNATURE,
    chunk("IHDR", Buffer.concat([u32(width, height), Buffer.from([depth, colour, 0, 0, 0])])),
    ...beforePixels,
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A soft gradient under a grain nobody can see: 2752 x 1536, and over a megabyte as a PNG. */
export function heavyPng(): Buffer {
  const width = 2752;
  const height = 1536;
  const rows = Buffer.alloc((width * 3 + 1) * height);
  let grain = 1;
  let at = 0;
  for (let y = 0; y < height; y += 1) {
    at += 1; // filter: none
    for (let x = 0; x < width; x += 1) {
      for (const base of [(x * 200) / width, (y * 200) / height, 120]) {
        grain = (grain * 1103515245 + 12345) & 0x7fffffff;
        rows[at] = base + ((grain >> 16) & 1);
        at += 1;
      }
    }
  }
  return png(width, height, [8, 2], rows);
}

/** One flat colour, one bit a pixel: already far smaller than any WebP of it. */
export function flatPng(width = 640, height = 400): Buffer {
  return png(width, height, [1, 0], Buffer.alloc((width / 8 + 1) * height));
}

/** A PNG that says it moves. One frame, which is enough to be animated. */
export function animatedPng(): Buffer {
  const width = 64;
  const height = 64;
  const frame = Buffer.concat([u32(0, width, height, 0, 0), Buffer.from([0, 1, 0, 1, 0, 0])]);
  const rows = Buffer.alloc((width * 3 + 1) * height, 0x55);
  for (let y = 0; y < height; y += 1) rows[y * (width * 3 + 1)] = 0;
  return png(width, height, [8, 2], rows, [chunk("acTL", u32(1, 0)), chunk("fcTL", frame)]);
}

/**
 * A photo as a phone stores it: 96 x 48 pixels on their side, red then blue,
 * with a flag that says to turn it. The right way up it is 48 x 96, red on top.
 */
export const SIDEWAYS_JPEG: Buffer = Buffer.from(
  "/9j/4QC8RXhpZgAASUkqAAgAAAAGABIBAwABAAAABgAAABoBBQABAAAAVgAAABsBBQABAAAAXgAAACgBAwABAAAAAgAAABMCAwABAAAAAQAAAGmHBAABAAAAZgAAAAAAAAA4YwAA6AMAADhjAADoAwAABgAAkAcABAAAADAyMTABkQcABAAAAAECAwAAoAcABAAAADAxMDABoAMAAQAAAP//AAACoAQAAQAAAGAAAAADoAQAAQAAADAAAAAAAAAA/+IB8ElDQ19QUk9GSUxFAAEBAAAB4GxjbXMEIAAAbW50clJHQiBYWVogB+IAAwAUAAkADgAdYWNzcE1TRlQAAAAAc2F3c2N0cmwAAAAAAAAAAAAAAAAAAPbWAAEAAAAA0y1oYW5keem/Vlo+AbaDI4VVRvdPqgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAKZGVzYwAAAPwAAAAkY3BydAAAASAAAAAid3RwdAAAAUQAAAAUY2hhZAAAAVgAAAAsclhZWgAAAYQAAAAUZ1hZWgAAAZgAAAAUYlhZWgAAAawAAAAUclRSQwAAAcAAAAAgZ1RSQwAAAcAAAAAgYlRSQwAAAcAAAAAgbWx1YwAAAAAAAAABAAAADGVuVVMAAAAIAAAAHABzAFIARwBCbWx1YwAAAAAAAAABAAAADGVuVVMAAAAGAAAAHABDAEMAMAAAWFlaIAAAAAAAAPbWAAEAAAAA0y1zZjMyAAAAAAABDD8AAAXd///zJgAAB5AAAP2S///7of///aIAAAPcAADAcVhZWiAAAAAAAABvoAAAOPIAAAOPWFlaIAAAAAAAAGKWAAC3iQAAGNpYWVogAAAAAAAAJKAAAA+FAAC2xHBhcmEAAAAAAAMAAAACZmkAAPKnAAANWQAAE9AAAApb/9sAQwADAgIDAgIDAwMDBAMDBAUIBQUEBAUKBwcGCAwKDAwLCgsLDQ4SEA0OEQ4LCxAWEBETFBUVFQwPFxgWFBgSFBUU/9sAQwEDBAQFBAUJBQUJFA0LDRQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQU/8AAEQgAMABgAwEiAAIRAQMRAf/EABYAAQEBAAAAAAAAAAAAAAAAAAAHCP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAWAQEBAQAAAAAAAAAAAAAAAAAACQf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwDMQDF1MwAAAEMAWbSZAAAAXMBGRWYAAABDAFm0mQAAAFzARkVmAAAAQwBZtJkAAAB//9k=",
  "base64",
);

export const GIF: Buffer = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

export const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="9"/></svg>\n';
