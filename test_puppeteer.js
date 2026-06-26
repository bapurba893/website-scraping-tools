/**
 * Puppeteer Web Scraper — Comprehensive Test
 * ============================================================
 * Handles: JS rendering, Math (MathJax/KaTeX), Tables, Code,
 *          Complex layouts, Noise removal, Markdown output
 *
 * Install:
 *   npm install puppeteer turndown turndown-plugin-gfm
 *
 * Run:
 *   node test_puppeteer.js
 */

const puppeteer = require("puppeteer");
const TurndownService = require("turndown");
const { gfm, tables, strikethrough } = require("turndown-plugin-gfm");
const fs = require("fs");
const path = require("path");
const { exec } = require("child_process");

// Fix for Puppeteer v22+ — waitForTimeout removed
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ─── OUTPUT FOLDER ───────────────────────────────────────────
const OUT_DIR = "results_puppeteer";
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR);

// ─── TEST URLs ────────────────────────────────────────────────
const TEST_URLS = [
  {
    url: "https://en.wikipedia.org/wiki/Schr%C3%B6dinger_equation",
    name: "wikipedia_math",
    desc: "Wikipedia — Heavy Math (MathJax)",
  },
  {
    url: "https://react.dev/learn",
    name: "react_learn",
    desc: "React Docs — JS Rendered SPA",
  },
  {
    url: "https://en.wikipedia.org/wiki/Synthetic_aperture_radar",
    name: "wikipedia_sar",
    desc: "wikipedia-sar — Simple Static",
  },
  {
    url: "https://katex.org/docs/supported.html",
    name: "katex_docs",
    desc: "KaTeX Docs — KaTeX Math Rendering",
  },
  {
    url: "https://en.wikipedia.org/wiki/Pythagorean_theorem",
    name: "wikipedia_pythagorean",
    desc: "Wikipedia — Mixed Math + Tables",
  },
];

// ─── NOISE SELECTORS TO REMOVE ───────────────────────────────
const NOISE_SELECTORS = [
  "header", "footer", "nav",
  "#mw-navigation", "#mw-head", "#mw-panel", "#mw-page-base",
  "#mw-head-base", ".mw-editsection", "#catlinks", "#footer",
  "#siteNotice", ".sister-projects", "#p-lang-btn",
  ".vector-header", ".vector-column-end", ".vector-sidebar",
  "#toc",                        // Wikipedia TOC (keep content)
  ".navbox", ".vertical-navbox", // Wikipedia navboxes
  ".reflist", ".reference",      // References section
  "script", "style", "noscript",
  ".cookie-banner", ".ad", ".ads", ".advertisement",
  "[aria-label='Advertisement']",
  ".docsearch", ".navbar",        // React docs nav
];

// ─── CONFIGURE TURNDOWN ───────────────────────────────────────
function buildTurndown() {
  const td = new TurndownService({
    headingStyle: "atx",          // # H1, ## H2 ...
    hr: "---",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",     // ```code```
    fence: "```",
    emDelimiter: "_",
    strongDelimiter: "**",
    linkStyle: "inlined",
  });

  // GFM: tables, strikethrough, task lists
  td.use(gfm);

  // ── Math Rule: MathJax (Wikipedia style) ──────────────────
  // MathJax wraps original TeX in <annotation encoding="application/x-tex">
  td.addRule("mathjax-display", {
    filter: (node) =>
      node.nodeName === "SPAN" &&
      node.classList.contains("mwe-math-element"),
    replacement: (content, node) => {
      const annotation = node.querySelector(
        'annotation[encoding="application/x-tex"]'
      );
      if (annotation) {
        const tex = annotation.textContent.trim();
        return `\n\n$$${tex}$$\n\n`;
      }
      return content;
    },
  });

  // ── Math Rule: KaTeX inline ────────────────────────────────
  td.addRule("katex-inline", {
    filter: (node) =>
      node.nodeName === "SPAN" && node.classList.contains("katex"),
    replacement: (content, node) => {
      const annotation = node.querySelector(
        'annotation[encoding="application/x-tex"]'
      );
      if (annotation) {
        const tex = annotation.textContent.trim();
        return `$${tex}$`;
      }
      return content;
    },
  });

  // ── Code blocks ────────────────────────────────────────────
  td.addRule("fenced-code", {
    filter: ["pre"],
    replacement: (content, node) => {
      const lang =
        (node.querySelector("code") &&
          [...node.querySelector("code").classList]
            .find((c) => c.startsWith("language-"))
            ?.replace("language-", "")) || "";
      const code = node.textContent || content;
      return `\n\n\`\`\`${lang}\n${code.trim()}\n\`\`\`\n\n`;
    },
  });

  // ── Preserve <br> as newline ───────────────────────────────
  td.addRule("line-break", {
    filter: "br",
    replacement: () => "\n",
  });

  // ── Remove empty links ─────────────────────────────────────
  td.addRule("empty-links", {
    filter: (node) =>
      node.nodeName === "A" && !node.textContent.trim(),
    replacement: () => "",
  });

  return td;
}

// ─── CLEAN MARKDOWN ───────────────────────────────────────────
function cleanMarkdown(md) {
  return md
    .replace(/\n{3,}/g, "\n\n")          // max 2 blank lines
    .replace(/^\s+$/gm, "")              // blank lines with spaces
    .replace(/\[\s*\]\([^)]*\)/g, "")    // empty links []()
    .replace(/!\[\]\([^)]*\)/g, "")      // empty images ![]()
    .replace(/^(\s*[-*]\s*){3,}$/gm, "") // stray list markers
    .replace(/\[edit\]/gi, "")           // Wikipedia [edit] buttons
    .replace(/\u00a0/g, " ")             // non-breaking spaces
    .trim();
}

// ─── SCRAPE ONE URL ───────────────────────────────────────────
async function scrapePage(browser, { url, name, desc }) {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`URL  : ${url}`);
  console.log(`Type : ${desc}`);

  const page = await browser.newPage();
  const t0 = Date.now();

  try {
    // ── Set realistic user agent ─────────────────────────────
    await page.setUserAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
        "AppleWebKit/537.36 (KHTML, like Gecko) " +
        "Chrome/125.0.0.0 Safari/537.36"
    );

    // ── Set viewport ─────────────────────────────────────────
    await page.setViewport({ width: 1280, height: 900 });

    // ── Navigate and wait for full render ────────────────────
    await page.goto(url, {
      waitUntil: "networkidle2",   // wait until network is quiet
      timeout: 60000,
    });

    // ── Extra wait for JS-heavy pages (React, SPAs) ──────────
    await sleep(2000);

    // ── Wait for MathJax to finish rendering ─────────────────
    try {
      await page.evaluate(async () => {
        if (window.MathJax) {
          await window.MathJax.typesetPromise?.();
        }
      });
    } catch (_) {}

    // ── Remove noise elements from DOM ───────────────────────
    await page.evaluate((selectors) => {
      selectors.forEach((sel) => {
        document.querySelectorAll(sel).forEach((el) => el.remove());
      });
    }, NOISE_SELECTORS);

    // ── Extract main content HTML ─────────────────────────────
    const rawHtml = await page.evaluate(() => {
      // Priority: article > main > body
      const article =
        document.querySelector("article") ||
        document.querySelector('[role="main"]') ||
        document.querySelector("main") ||
        document.querySelector("#content") ||
        document.querySelector(".mw-parser-output") || // Wikipedia
        document.body;
      return article ? article.innerHTML : document.body.innerHTML;
    });

    // ── Take screenshot ───────────────────────────────────────
    const screenshotPath = path.join(OUT_DIR, `${name}_screenshot.png`);
    await page.screenshot({ path: screenshotPath, fullPage: false });

    // ── Convert HTML → Markdown ───────────────────────────────
    const td = buildTurndown();
    const rawMd = td.turndown(rawHtml);
    const cleanMd = cleanMarkdown(rawMd);

    const elapsed = ((Date.now() - t0) / 1000).toFixed(2);

    // ── Token estimates (word-level approximation) ────────────
    const rawTokens = rawMd.trim().split(/\s+/).length;
    const cleanTokens = cleanMd.trim().split(/\s+/).length;
    const noiseReduced = (
      ((rawTokens - cleanTokens) / rawTokens) * 100
    ).toFixed(1);

    // ── Save raw markdown ─────────────────────────────────────
    const rawPath = path.join(OUT_DIR, `${name}_raw.md`);
    fs.writeFileSync(rawPath, rawMd, "utf8");

    // ── Save clean markdown ───────────────────────────────────
    const cleanPath = path.join(OUT_DIR, `${name}.md`);
    fs.writeFileSync(cleanPath, cleanMd, "utf8");

    console.log(`Time    : ${elapsed}s`);
    console.log(`Raw     : ${rawMd.length.toLocaleString()} chars | ${rawTokens.toLocaleString()} tokens → ${rawPath}`);
    console.log(`Cleaned : ${cleanMd.length.toLocaleString()} chars | ${cleanTokens.toLocaleString()} tokens → ${cleanPath}`);
    console.log(`Noise removed : ${noiseReduced}%`);

    await page.close();

    return { name, url, elapsed: parseFloat(elapsed), rawTokens, cleanTokens, noiseReduced: parseFloat(noiseReduced), cleanPath, success: true };

  } catch (err) {
    const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
    console.error(`ERROR after ${elapsed}s: ${err.message}`);
    await page.close();
    return { name, url, elapsed: parseFloat(elapsed), rawTokens: 0, cleanTokens: 0, noiseReduced: 0, cleanPath: null, success: false, error: err.message };
  }
}

// ─── OPEN IN BROWSER ─────────────────────────────────────────
function openInBrowser(filePath) {
  const absPath = path.resolve(filePath).replace(/\\/g, "/");
  const fileUrl = `file:///${absPath}`;
  const cmd =
    process.platform === "win32"
      ? `start "" "${fileUrl}"`
      : process.platform === "darwin"
      ? `open "${fileUrl}"`
      : `xdg-open "${fileUrl}"`;
  exec(cmd);
}

// ─── PRINT SUMMARY TABLE ─────────────────────────────────────
function printSummary(results) {
  console.log(`\n${"=".repeat(70)}`);
  console.log(" ".repeat(28) + "SUMMARY");
  console.log("=".repeat(70));
  console.log(
    `${"Site".padEnd(28)} ${"Time".padStart(6)} ${"Raw tok".padStart(9)} ${"Clean tok".padStart(10)} ${"Reduction".padStart(10)}`
  );
  console.log("-".repeat(70));
  for (const r of results) {
    if (r.success) {
      console.log(
        `${r.name.padEnd(28)} ${(r.elapsed + "s").padStart(6)} ${r.rawTokens.toLocaleString().padStart(9)} ${r.cleanTokens.toLocaleString().padStart(10)} ${(r.noiseReduced + "%").padStart(10)}`
      );
    } else {
      console.log(`${r.name.padEnd(28)} FAILED — ${r.error}`);
    }
  }
  console.log("=".repeat(70));
}

// ─── MAIN ─────────────────────────────────────────────────────
(async () => {
  console.log("=".repeat(60));
  console.log("   Puppeteer Scraper — Comprehensive Test");
  console.log("=".repeat(60));

  // Launch browser (headless: false lets you see the browser live)
  const browser = await puppeteer.launch({
    headless: true,            // set false to watch it work
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
    ],
  });

  const results = [];

  for (const target of TEST_URLS) {
    const result = await scrapePage(browser, target);
    results.push(result);

    // Open the clean markdown in Chrome after each page
    if (result.success && result.cleanPath) {
      openInBrowser(result.cleanPath);
    }
  }

  await browser.close();

  printSummary(results);

  console.log(`\n✅ All results saved in: ${path.resolve(OUT_DIR)}/`);
  console.log("   Open any .md file in Chrome to view rendered output.\n");
})();
