/**
 * Puppeteer Web Scraper — Comprehensive Test
 * ============================================================
 * Handles: JS rendering, Math (MathJax/KaTeX), Tables, Code,
 *          Images (embedded as base64), Noise removal,
 *          Single Page + Full Site Crawl modes
 *
 * Install:
 *   npm install puppeteer turndown turndown-plugin-gfm axios
 *
 * Run:
 *   node test_puppeteer.js
 */

const puppeteer = require("puppeteer");
const TurndownService = require("turndown");
const { gfm } = require("turndown-plugin-gfm");
const fs = require("fs");
const path = require("path");
const https = require("https");
const http = require("http");
const { URL } = require("url");

// Fix for Puppeteer v22+ — waitForTimeout removed
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ─── OUTPUT FOLDER ───────────────────────────────────────────
const OUT_DIR = "results_puppeteer";
if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR);

// ─── SINGLE PAGE TEST URLs ────────────────────────────────────
const SINGLE_PAGE_URLS = [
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
    url: "https://news.ycombinator.com",
    name: "hackernews",
    desc: "Hacker News — Simple Static",
  },
];

// ─── FULL SITE CRAWL URL ──────────────────────────────────────
const CRAWL_SITE = {
  url: "https://books.toscrape.com",   // small demo site ~50 pages, safe to crawl
  name: "books_toscrape",
  desc: "Books to Scrape — Full Site Crawl",
  maxPages: 10,                         // limit to 10 pages
};

// ─── NOISE SELECTORS TO REMOVE ───────────────────────────────
const NOISE_SELECTORS = [
  "header", "footer", "nav",
  "#mw-navigation", "#mw-head", "#mw-panel", "#mw-page-base",
  "#mw-head-base", ".mw-editsection", "#catlinks", "#footer",
  "#siteNotice", ".sister-projects", "#p-lang-btn",
  ".vector-header", ".vector-column-end", ".vector-sidebar",
  ".navbox", ".vertical-navbox",
  ".reflist", ".reference",
  "script", "style", "noscript",
  ".cookie-banner", ".ad", ".ads", ".advertisement",
  "[aria-label='Advertisement']",
  ".docsearch", ".navbar",
];

// ─── DOWNLOAD IMAGE AS BASE64 ─────────────────────────────────
function downloadImageAsBase64(imageUrl) {
  return new Promise((resolve) => {
    try {
      const parsedUrl = new URL(imageUrl);
      const client = parsedUrl.protocol === "https:" ? https : http;
      const req = client.get(imageUrl, { timeout: 5000 }, (res) => {
        if (res.statusCode !== 200) { resolve(null); return; }
        const contentType = res.headers["content-type"] || "image/png";
        // Skip SVG and tiny images
        if (contentType.includes("svg")) { resolve(null); return; }
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const buffer = Buffer.concat(chunks);
          if (buffer.length < 500) { resolve(null); return; } // skip tiny icons
          const b64 = buffer.toString("base64");
          resolve(`data:${contentType};base64,${b64}`);
        });
      });
      req.on("error", () => resolve(null));
      req.on("timeout", () => { req.destroy(); resolve(null); });
    } catch {
      resolve(null);
    }
  });
}

// ─── EMBED IMAGES IN MARKDOWN ────────────────────────────────
async function embedImages(markdown, baseUrl) {
  const imageRegex = /!\[([^\]]*)\]\(([^)]+)\)/g;
  const matches = [...markdown.matchAll(imageRegex)];
  if (matches.length === 0) return markdown;

  console.log(`    📸 Embedding ${matches.length} image(s) as base64...`);

  for (const match of matches) {
    const [fullMatch, altText, imgUrl] = match;
    try {
      // Resolve relative URLs
      const absoluteUrl = new URL(imgUrl, baseUrl).href;
      const base64Data = await downloadImageAsBase64(absoluteUrl);
      if (base64Data) {
        markdown = markdown.replace(fullMatch, `![${altText}](${base64Data})`);
      }
    } catch {
      // leave original link if anything fails
    }
  }
  return markdown;
}

// ─── CONFIGURE TURNDOWN ───────────────────────────────────────
function buildTurndown() {
  const td = new TurndownService({
    headingStyle: "atx",
    hr: "---",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    fence: "```",
    emDelimiter: "_",
    strongDelimiter: "**",
    linkStyle: "inlined",
  });

  td.use(gfm);

  // Math: MathJax (Wikipedia)
  td.addRule("mathjax-display", {
    filter: (node) =>
      node.nodeName === "SPAN" && node.classList.contains("mwe-math-element"),
    replacement: (content, node) => {
      const annotation = node.querySelector('annotation[encoding="application/x-tex"]');
      if (annotation) return `\n\n$$${annotation.textContent.trim()}$$\n\n`;
      return content;
    },
  });

  // Math: KaTeX inline
  td.addRule("katex-inline", {
    filter: (node) =>
      node.nodeName === "SPAN" && node.classList.contains("katex"),
    replacement: (content, node) => {
      const annotation = node.querySelector('annotation[encoding="application/x-tex"]');
      if (annotation) return `$${annotation.textContent.trim()}$`;
      return content;
    },
  });

  // Code blocks with language
  td.addRule("fenced-code", {
    filter: ["pre"],
    replacement: (content, node) => {
      const lang =
        (node.querySelector("code") &&
          [...node.querySelector("code").classList]
            .find((c) => c.startsWith("language-"))
            ?.replace("language-", "")) || "";
      return `\n\n\`\`\`${lang}\n${node.textContent.trim()}\n\`\`\`\n\n`;
    },
  });

  td.addRule("line-break", {
    filter: "br",
    replacement: () => "\n",
  });

  td.addRule("empty-links", {
    filter: (node) => node.nodeName === "A" && !node.textContent.trim(),
    replacement: () => "",
  });

  return td;
}

// ─── CLEAN MARKDOWN ───────────────────────────────────────────
function cleanMarkdown(md) {
  return md
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\s+$/gm, "")
    .replace(/\[\s*\]\([^)]*\)/g, "")
    .replace(/^(\s*[-*]\s*){3,}$/gm, "")
    .replace(/\[edit\]/gi, "")
    .replace(/\u00a0/g, " ")
    .trim();
}

// ─── COUNT TOKENS ────────────────────────────────────────────
function countTokens(text) {
  return Math.ceil(text.split(/\s+/).filter(Boolean).length * 0.75);
}

// ─── SCRAPE ONE PAGE ─────────────────────────────────────────
async function scrapePage(page, url, td) {
  await page.goto(url, { waitUntil: "networkidle2", timeout: 30000 });
  await sleep(2000);

  // Remove noise from DOM
  await page.evaluate((selectors) => {
    selectors.forEach((sel) => {
      document.querySelectorAll(sel).forEach((el) => el.remove());
    });
  }, NOISE_SELECTORS);

  // Get HTML of main content
  const html = await page.evaluate(() => {
    const main =
      document.querySelector("main") ||
      document.querySelector("article") ||
      document.querySelector("#bodyContent") ||  // Wikipedia
      document.querySelector(".content") ||
      document.body;
    return main.innerHTML;
  });

  return { html };
}

// ─── EXTRACT LINKS FROM PAGE ─────────────────────────────────
async function extractLinks(page, baseOrigin) {
  return await page.evaluate((origin) => {
    return [...document.querySelectorAll("a[href]")]
      .map((a) => {
        try { return new URL(a.href).href; } catch { return null; }
      })
      .filter((href) => href && href.startsWith(origin))
      .filter((href) => !href.match(/\.(pdf|zip|jpg|jpeg|png|gif|svg|css|js)$/i))
      .filter((href) => !href.includes("#"))
      .slice(0, 50); // don't collect too many at once
  }, baseOrigin);
}

// ─── TEST SINGLE PAGE ────────────────────────────────────────
async function testSinglePage(page, td, { url, name, desc }) {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`URL  : ${url}`);
  console.log(`Type : ${desc}`);

  const startTime = Date.now();
  try {
    const { html } = await scrapePage(page, url, td);
    let rawMd = td.turndown(html);
    let cleanMd = cleanMarkdown(rawMd);

    // Embed images
    cleanMd = await embedImages(cleanMd, url);

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    const rawTokens = countTokens(rawMd);
    const cleanTokens = countTokens(cleanMd);
    const reduction = (((rawTokens - cleanTokens) / rawTokens) * 100).toFixed(1);

    // Save files
    const rawPath = path.join(OUT_DIR, `${name}_raw.md`);
    const cleanPath = path.join(OUT_DIR, `${name}.md`);
    const ssPath = path.join(OUT_DIR, `${name}_screenshot.png`);
    fs.writeFileSync(rawPath, rawMd, "utf-8");
    fs.writeFileSync(cleanPath, cleanMd, "utf-8");
    await page.screenshot({ path: ssPath, fullPage: true });

    console.log(`Time : ${elapsed}s`);
    console.log(`Raw  : ${rawMd.length} chars | ${rawTokens} tokens → ${rawPath}`);
    console.log(`Clean: ${cleanMd.length} chars | ${cleanTokens} tokens → ${cleanPath}`);
    console.log(`Noise removed: ${reduction}%`);
    console.log(`Screenshot  : ${ssPath}`);

    return { name, elapsed: parseFloat(elapsed), rawTokens, cleanTokens, reduction, status: "ok" };
  } catch (err) {
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
    console.log(`ERROR after ${elapsed}s: ${err.message}`);
    return { name, elapsed: parseFloat(elapsed), status: "failed", error: err.message };
  }
}

// ─── FULL SITE CRAWL ─────────────────────────────────────────
async function crawlFullSite(page, td, { url, name, desc, maxPages }) {
  console.log(`\n${"=".repeat(60)}`);
  console.log(`FULL SITE CRAWL`);
  console.log(`Seed : ${url}`);
  console.log(`Desc : ${desc}`);
  console.log(`Limit: ${maxPages} pages`);
  console.log(`${"=".repeat(60)}`);

  const siteDir = path.join(OUT_DIR, name);
  if (!fs.existsSync(siteDir)) fs.mkdirSync(siteDir);

  const visited = new Set();
  const queue = [url];
  const origin = new URL(url).origin;
  const results = [];
  const startAll = Date.now();

  while (queue.length > 0 && visited.size < maxPages) {
    const currentUrl = queue.shift();
    if (visited.has(currentUrl)) continue;
    visited.add(currentUrl);

    const pageNum = visited.size;
    console.log(`\n[${pageNum}/${maxPages}] Scraping: ${currentUrl}`);

    const startTime = Date.now();
    try {
      const { html } = await scrapePage(page, currentUrl, td);
      let rawMd = td.turndown(html);
      let cleanMd = cleanMarkdown(rawMd);
      cleanMd = await embedImages(cleanMd, currentUrl);

      const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
      const rawTokens = countTokens(rawMd);
      const cleanTokens = countTokens(cleanMd);
      const reduction = (((rawTokens - cleanTokens) / rawTokens) * 100).toFixed(1);

      // Safe filename from URL
      const safeName = currentUrl
        .replace(/https?:\/\//, "")
        .replace(/[^a-z0-9]/gi, "_")
        .substring(0, 60);
      const cleanPath = path.join(siteDir, `${safeName}.md`);
      fs.writeFileSync(cleanPath, cleanMd, "utf-8");

      console.log(`  ✅ ${elapsed}s | ${cleanTokens} tokens | noise: ${reduction}% → ${cleanPath}`);
      results.push({ url: currentUrl, elapsed: parseFloat(elapsed), rawTokens, cleanTokens, reduction, status: "ok" });

      // Collect new links
      if (visited.size < maxPages) {
        const links = await extractLinks(page, origin);
        for (const link of links) {
          if (!visited.has(link) && !queue.includes(link)) {
            queue.push(link);
          }
        }
      }
    } catch (err) {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(2);
      console.log(`  ❌ ERROR after ${elapsed}s: ${err.message}`);
      results.push({ url: currentUrl, elapsed: parseFloat(elapsed), status: "failed", error: err.message });
    }
  }

  const totalTime = ((Date.now() - startAll) / 1000).toFixed(2);
  const totalTokens = results.filter(r => r.status === "ok").reduce((s, r) => s + r.cleanTokens, 0);

  console.log(`\n${"=".repeat(60)}`);
  console.log(`CRAWL COMPLETE`);
  console.log(`Pages crawled : ${visited.size}`);
  console.log(`Total time    : ${totalTime}s`);
  console.log(`Total tokens  : ${totalTokens}`);
  console.log(`Output folder : ${siteDir}/`);
  console.log(`${"=".repeat(60)}`);

  return { name, totalTime, pagesCount: visited.size, totalTokens, results };
}

// ─── PRINT SUMMARY ───────────────────────────────────────────
function printSummary(results) {
  console.log(`\n${"=".repeat(70)}`);
  console.log(`${"SINGLE PAGE SUMMARY".padStart(45)}`);
  console.log(`${"=".repeat(70)}`);
  console.log(`${"Site".padEnd(30)} ${"Time".padStart(7)} ${"Raw tok".padStart(9)} ${"Clean tok".padStart(10)} ${"Reduction".padStart(10)}`);
  console.log(`${"-".repeat(70)}`);
  for (const r of results) {
    if (r.status === "ok") {
      console.log(
        `${r.name.padEnd(30)} ${(r.elapsed + "s").padStart(7)} ${String(r.rawTokens).padStart(9)} ${String(r.cleanTokens).padStart(10)} ${(r.reduction + "%").padStart(10)}`
      );
    } else {
      console.log(`${r.name.padEnd(30)} FAILED — ${r.error}`);
    }
  }
  console.log(`${"=".repeat(70)}`);
}

// ─── OPEN IN BROWSER ─────────────────────────────────────────
function openInBrowser(filePath) {
  const absPath = path.resolve(filePath);
  const { exec } = require("child_process");
  exec(`start "" "${absPath}"`); // Windows
}

// ─── MAIN ────────────────────────────────────────────────────
async function main() {
  const browser = await puppeteer.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await page.setUserAgent(
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
  );

  const td = buildTurndown();
  const singleResults = [];

  console.log(`\n${"=".repeat(60)}`);
  console.log(`   Puppeteer Scraper — Comprehensive Test`);
  console.log(`${"=".repeat(60)}`);

  // ── MODE 1: Single Page Tests ──────────────────────────────
  console.log(`\n📄 MODE 1: SINGLE PAGE TESTS`);
  for (const site of SINGLE_PAGE_URLS) {
    const result = await testSinglePage(page, td, site);
    singleResults.push(result);

    // Auto-open first result in browser
    if (result.status === "ok" && singleResults.length === 1) {
      openInBrowser(path.join(OUT_DIR, `${site.name}.md`));
    }
  }

  printSummary(singleResults);

  // ── MODE 2: Full Site Crawl ────────────────────────────────
  console.log(`\n🌐 MODE 2: FULL SITE CRAWL`);
  await crawlFullSite(page, td, CRAWL_SITE);

  await browser.close();

  console.log(`\n✅ All results saved in: ${path.resolve(OUT_DIR)}/`);
  console.log(`   Single pages : ${OUT_DIR}/*.md`);
  console.log(`   Full site    : ${OUT_DIR}/${CRAWL_SITE.name}/*.md`);
  console.log(`   Open any .md file in Chrome to view rendered output.`);
}

main().catch(console.error);
