import sharp from 'sharp';

/** Uploads for the file tests (Slice 13). */

/** A real JPEG of the given size, with EXIF data a camera would write. */
export async function photo(width = 3000, height = 2000, orientation?: number): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } },
  })
    .jpeg()
    .withMetadata({
      ...(orientation ? { orientation } : {}),
      exif: { IFD0: { Make: 'TestCam', Model: 'Secret Model', Artist: 'Jane Doe' } },
    })
    .toBuffer();
}

/** A minimal PDF, enough for the checks (and for a viewer). */
export const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
  'latin1',
);
