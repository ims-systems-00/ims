/**
 * Saves the passport as a PNG. The browser renders the live element itself
 * (html-to-image draws it through an SVG foreignObject), so gradients, masks,
 * stamp ink and fonts come out exactly as on screen.
 *
 * Keep SVG drawing inside the passport styled with attributes, not CSS
 * classes: computed styles are copied onto HTML elements only.
 */
const fileName = (name: string) =>
  `${name.replace(/[^\w\s-]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "organisation"}-compliance-passport.png`;

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

let fontCss: Promise<string> | null = null;

/**
 * The app's own (self-hosted) fonts as data URLs, so the image uses the same
 * typeface. Stylesheets from other origins cannot be read and are skipped.
 */
function embeddedFonts(): Promise<string> {
  fontCss ??= (async () => {
    const rules: CSSFontFaceRule[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let list: CSSRuleList;
      try {
        list = sheet.cssRules;
      } catch {
        continue;
      }
      for (const rule of Array.from(list)) if (rule instanceof CSSFontFaceRule) rules.push(rule);
    }
    const parts = await Promise.all(
      rules.map(async (rule) => {
        const m = /url\((["']?)([^"')]+)\1\)/.exec(rule.style.getPropertyValue("src"));
        if (!m) return "";
        try {
          const href = new URL(m[2]!, rule.parentStyleSheet?.href ?? window.location.href).href;
          const res = await fetch(href);
          if (!res.ok) return "";
          return rule.cssText.replace(m[0], `url("${await readAsDataUrl(await res.blob())}")`);
        } catch {
          return "";
        }
      }),
    );
    return parts.join("\n");
  })();
  return fontCss;
}

export async function downloadPassportImage(node: HTMLElement, name: string) {
  const [{ toPng }, fontEmbedCSS] = await Promise.all([import("html-to-image"), embeddedFonts()]);
  await document.fonts?.ready;
  // Stop animations so stamps and bars are drawn at their final frame.
  node.classList.add("pp-capture");
  try {
    const url = await toPng(node, { pixelRatio: Math.max(2, window.devicePixelRatio || 1), fontEmbedCSS, cacheBust: true });
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName(name);
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    node.classList.remove("pp-capture");
  }
}
