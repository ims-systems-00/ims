import { describe, expect, it } from "vitest";
import { PDFDocument, degrees } from "pdf-lib";
import { pageDisplayFrame } from "../src/modules/document-management/services/document-signature-stamp";

/** Apply a PDF matrix [a b c d e f] to a point. */
function apply(m: number[], x: number, y: number) {
  return { x: m[0]! * x + m[2]! * y + m[4]!, y: m[1]! * x + m[3]! * y + m[5]! };
}

describe("signature stamp lands where it was placed on the displayed page", () => {
  // A4 portrait with a CropBox inset; the viewer shows only the crop.
  const crop = { x: 50, y: 40, width: 400, height: 700 };

  async function page(rotation: number) {
    const pdf = await PDFDocument.create();
    const p = pdf.addPage([595, 842]);
    p.setCropBox(crop.x, crop.y, crop.width, crop.height);
    p.setRotation(degrees(rotation));
    return p;
  }

  it.each([
    // Display top-left corner → the user-space corner a viewer shows there.
    [0, { x: 50, y: 740 }],
    [90, { x: 50, y: 40 }],
    [180, { x: 450, y: 40 }],
    [270, { x: 450, y: 740 }],
  ])("rotation %i°", async (rotation, expectedTopLeft) => {
    const frame = pageDisplayFrame(await page(rotation));
    const sideways = rotation % 180 !== 0;
    expect(frame.width).toBe(sideways ? 700 : 400);
    expect(frame.height).toBe(sideways ? 400 : 700);
    // Display space has y up, so the top-left is (0, height).
    expect(apply(frame.matrix, 0, frame.height)).toEqual(expectedTopLeft);
    // The whole displayed page stays inside the CropBox.
    for (const [dx, dy] of [[0, 0], [frame.width, 0], [0, frame.height], [frame.width, frame.height]]) {
      const p = apply(frame.matrix, dx!, dy!);
      expect(p.x).toBeGreaterThanOrEqual(crop.x);
      expect(p.x).toBeLessThanOrEqual(crop.x + crop.width);
      expect(p.y).toBeGreaterThanOrEqual(crop.y);
      expect(p.y).toBeLessThanOrEqual(crop.y + crop.height);
    }
  });
});
