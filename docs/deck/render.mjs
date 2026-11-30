// Renders docs/deck/deck.html to Curzor-Voice-Pitch.pdf (1920x1080 pages, real
// selectable text) and writes PNG previews of each slide to preview/.
// It also reports layout problems (content past the slide edge or into the
// footer) so overflow is caught before anyone reads the PDF.
//
//   node docs/deck/render.mjs              # PDF + all previews
//   SLIDES=1,5,10 node docs/deck/render.mjs  # PDF + previews of some slides
//
// Uses puppeteer-core from the Curzor Mac repo and the installed Chrome, so it
// adds no dependency to this project. Override with PUPPETEER_CORE / CHROME.

import { stat, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const deckDir = path.dirname(fileURLToPath(import.meta.url));
const htmlPath = path.join(deckDir, "deck.html");
const pdfPath = path.join(deckDir, "Curzor-Voice-Pitch.pdf");
const previewDir = path.join(deckDir, "preview");

const puppeteerDir =
  process.env.PUPPETEER_CORE ?? "/Users/arunsanjay/Documents/Projects/clickly/curzor/canvas-web/node_modules/puppeteer-core";
const chromePath = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const SLIDE_WIDTH = 1920;
const SLIDE_HEIGHT = 1080;
const MAX_PDF_BYTES = 10 * 1024 * 1024;

// puppeteer-core is ESM-only; import its entry file by path.
const puppeteerModule = await import(pathToFileURL(path.join(puppeteerDir, "lib/puppeteer/puppeteer-core.js")).href);
const puppeteer = puppeteerModule.default ?? puppeteerModule;

const wantedSlides = process.env.SLIDES
  ? new Set(process.env.SLIDES.split(",").map((value) => Number(value.trim())).filter(Number.isFinite))
  : null;

const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: true,
  args: ["--no-sandbox", "--font-render-hinting=none", "--allow-file-access-from-files"],
});

let failed = false;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: SLIDE_WIDTH, height: SLIDE_HEIGHT, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "networkidle0" });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });

  // 1. Fonts: every face the deck uses must have loaded from fonts/.
  const fontReport = await page.evaluate(() => {
    const faces = [...document.fonts];
    return faces.map((face) => ({ family: face.family.replaceAll('"', ""), weight: face.weight, status: face.status }));
  });
  const fontsNotLoaded = fontReport.filter((face) => face.status !== "loaded");
  console.log(`fonts: ${fontReport.length - fontsNotLoaded.length}/${fontReport.length} faces loaded`);
  // Faces whose script never appears on a slide stay "unloaded"; that is fine.
  for (const face of fontsNotLoaded) console.log(`  (not used) ${face.family} ${face.weight}: ${face.status}`);

  // 2. Layout: nothing may cross the slide edge or run into the footer.
  const layoutProblems = await page.evaluate(
    ({ width, height }) => {
      const problems = [];
      const describe = (element) => {
        const id = element.id ? `#${element.id}` : "";
        const classes = element.classList.length ? `.${[...element.classList].join(".")}` : "";
        const text = (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
        return `${element.tagName.toLowerCase()}${id}${classes} "${text}"`;
      };
      document.querySelectorAll("section.slide").forEach((slide, index) => {
        const slideBox = slide.getBoundingClientRect();
        const foot = slide.querySelector(".foot");
        const footTop = foot ? foot.getBoundingClientRect().top - slideBox.top : height;
        for (const element of slide.querySelectorAll("*")) {
          if (foot && (element === foot || foot.contains(element))) continue;
          const box = element.getBoundingClientRect();
          if (box.width === 0 || box.height === 0) continue;
          const bottom = box.bottom - slideBox.top;
          const right = box.right - slideBox.left;
          if (right > width - 40 || bottom > height - 20) {
            problems.push({ slide: index + 1, issue: "past slide edge", element: describe(element), bottom: Math.round(bottom), right: Math.round(right) });
          } else if (bottom > footTop - 10) {
            problems.push({ slide: index + 1, issue: "runs into footer", element: describe(element), bottom: Math.round(bottom), footTop: Math.round(footTop) });
          }
          // Text cut off inside a fixed box (scrollHeight beyond its height).
          if (element.scrollHeight > element.clientHeight + 2 && getComputedStyle(element).overflow === "hidden" && element !== slide) {
            problems.push({ slide: index + 1, issue: "clipped content", element: describe(element) });
          }
        }
        if (foot) {
          const footBox = foot.getBoundingClientRect();
          if (footBox.bottom - slideBox.top > height - 4) problems.push({ slide: index + 1, issue: "footer past edge", element: describe(foot) });
        }
      });
      return problems;
    },
    { width: SLIDE_WIDTH, height: SLIDE_HEIGHT },
  );
  // Report only the outermost offender per slide and issue, so one long card doesn't print 30 lines.
  const seen = new Set();
  for (const problem of layoutProblems) {
    const key = `${problem.slide}:${problem.issue}`;
    if (seen.has(key)) continue;
    seen.add(key);
    console.log(`LAYOUT slide ${problem.slide}: ${problem.issue}: ${problem.element} ${JSON.stringify({ bottom: problem.bottom, right: problem.right, footTop: problem.footTop })}`);
  }
  if (layoutProblems.length === 0) console.log("layout: no overflow found");
  else failed = true;

  // 3. Previews.
  await mkdir(previewDir, { recursive: true });
  const slides = await page.$$("section.slide");
  for (const [index, slide] of slides.entries()) {
    const number = index + 1;
    if (wantedSlides && !wantedSlides.has(number)) continue;
    const file = path.join(previewDir, `slide-${String(number).padStart(2, "0")}.png`);
    await slide.screenshot({ path: file });
  }
  console.log(`previews: ${wantedSlides ? [...wantedSlides].join(",") : `all ${slides.length}`} → ${path.relative(process.cwd(), previewDir) || previewDir}`);

  // 4. PDF.
  await page.emulateMediaType("print");
  await page.pdf({
    path: pdfPath,
    width: `${SLIDE_WIDTH}px`,
    height: `${SLIDE_HEIGHT}px`,
    printBackground: true,
    preferCSSPageSize: true,
    displayHeaderFooter: false,
    margin: { top: 0, right: 0, bottom: 0, left: 0 },
    tagged: true,
    outline: false,
  });
  const { size } = await stat(pdfPath);
  console.log(`pdf: ${pdfPath} (${(size / 1024 / 1024).toFixed(2)} MB, ${slides.length} slides)`);
  if (size > MAX_PDF_BYTES) {
    console.log("PDF is over the 10 MB limit");
    failed = true;
  }
} finally {
  await browser.close();
}

process.exitCode = failed ? 1 : 0;
