#!/usr/bin/env python3
"""
test_playwright.py
────────────────────────────────────────────────────────────────
Full-featured Playwright scraper with:
  ✅ JS rendering (waits for full page load)
  ✅ Math / LaTeX preservation (MathML → LaTeX via alttext)
  ✅ Code block detection & language tagging
  ✅ Table preservation
  ✅ Image alt-text + URL capture
  ✅ Noise removal (nav, footer, banners, cookie popups)
  ✅ Token count reporting
  ✅ Output saved to results_playwright/ for easy comparison

Install:
    pip install playwright markdownify tiktoken beautifulsoup4 lxml
    playwright install chromium

Run:
    python test_playwright.py
"""

import asyncio
import os
import re
import time

import tiktoken
from bs4 import BeautifulSoup, Comment
from markdownify import markdownify as md
from playwright.async_api import async_playwright

# ── Output folder ─────────────────────────────────────────────
OUTPUT_DIR = "results_playwright"
os.makedirs(OUTPUT_DIR, exist_ok=True)

# ── Test URLs ─────────────────────────────────────────────────
URLS = [
    {
        "url": "https://en.wikipedia.org/wiki/Synthetic_aperture_radar",
        "filename": "wikipedia_sar",
        # Wait until the article body is fully painted
        "wait_for_selector": "#mw-content-text",
        "wait_for_js": None,
    },
    {
        "url": "https://react.dev/learn",
        "filename": "react_learn",
        # React docs are JS-rendered — wait for <article>
        "wait_for_selector": "article",
        "wait_for_js": None,
    },
    {
        "url": "https://news.ycombinator.com",
        "filename": "hackernews",
        "wait_for_selector": ".itemlist",
        "wait_for_js": None,
    },
]


# ─────────────────────────────────────────────────────────────
# STEP 1 — Math preservation (before markdownify strips MathML)
# ─────────────────────────────────────────────────────────────
def replace_math_elements(soup: BeautifulSoup) -> BeautifulSoup:
    """
    Wikipedia stores LaTeX in:
      <math alttext="\\LaTeX expression"> ... </math>
      <img class="mwe-math-fallback-image-inline" alt="\\expression">

    This replaces them with plain-text LaTeX markers BEFORE
    markdownify converts the HTML, so the math survives conversion.
    """
    # 1. Replace <math> tags — use alttext attribute for LaTeX
    for math_tag in soup.find_all("math"):
        latex = math_tag.get("alttext", "").strip()
        if not latex:
            # fallback: try annotation child
            ann = math_tag.find("annotation", encoding="application/x-tex")
            if ann:
                latex = ann.get_text(strip=True)
        if latex:
            # Detect display vs inline by checking parent context
            parent = math_tag.find_parent(["dd", "dt", "p", "li"])
            if math_tag.get("display") == "block" or not parent:
                replacement = soup.new_string(f"\n$$\n{latex}\n$$\n")
            else:
                replacement = soup.new_string(f"${latex}$")
            math_tag.replace_with(replacement)

    # 2. Replace math fallback images (Wikipedia renders math as PNG fallback)
    for img in soup.find_all("img", class_=re.compile(r"mwe-math")):
        latex = img.get("alt", "").strip()
        if latex:
            if "display" in img.get("class", []) or "block" in img.get("class", []):
                replacement = soup.new_string(f"\n$$\n{latex}\n$$\n")
            else:
                replacement = soup.new_string(f"${latex}$")
            img.replace_with(replacement)

    # 3. Handle KaTeX / MathJax spans (React docs, other modern sites)
    for span in soup.find_all("span", class_=re.compile(r"katex|mathjax|math-inline|math-display")):
        latex = span.get("data-latex", "") or span.get("title", "")
        if latex:
            if "display" in span.get("class", []):
                replacement = soup.new_string(f"\n$$\n{latex}\n$$\n")
            else:
                replacement = soup.new_string(f"${latex}$")
            span.replace_with(replacement)

    return soup


# ─────────────────────────────────────────────────────────────
# STEP 2 — Code block preservation
# ─────────────────────────────────────────────────────────────
def tag_code_blocks(soup: BeautifulSoup) -> BeautifulSoup:
    """
    Detect language from class names on <code> and <pre> blocks
    so markdownify emits fenced ``` blocks with language tags.
    E.g.: class="language-python" → ```python
    """
    for pre in soup.find_all("pre"):
        code = pre.find("code")
        if code:
            # Detect language from class like "language-js", "lang-python", etc.
            classes = " ".join(code.get("class", []))
            lang_match = re.search(r"language-(\w+)|lang-(\w+)", classes)
            lang = ""
            if lang_match:
                lang = lang_match.group(1) or lang_match.group(2)
            # markdownify respects class="language-X" on <code> inside <pre>
            if lang:
                code["class"] = [f"language-{lang}"]
    return soup


# ─────────────────────────────────────────────────────────────
# STEP 3 — Image handling
# ─────────────────────────────────────────────────────────────
def process_images(soup: BeautifulSoup, base_url: str) -> BeautifulSoup:
    """
    Keep images as Markdown image links: ![alt text](url)
    markdownify handles this automatically, but we normalise
    relative URLs to absolute ones here.
    """
    from urllib.parse import urljoin, urlparse

    parsed_base = urlparse(base_url)
    base = f"{parsed_base.scheme}://{parsed_base.netloc}"

    for img in soup.find_all("img"):
        src = img.get("src", "")
        if src and not src.startswith(("http://", "https://", "data:")):
            img["src"] = urljoin(base, src)
        # If no alt text, use filename as fallback
        if not img.get("alt"):
            img["alt"] = os.path.basename(img.get("src", "image"))

    return soup


# ─────────────────────────────────────────────────────────────
# STEP 4 — Remove noise elements
# ─────────────────────────────────────────────────────────────
NOISE_SELECTORS = [
    # Generic navigation / layout
    "nav", "header", "footer",
    "[role='navigation']", "[role='banner']", "[role='contentinfo']",

    # Wikipedia-specific
    "#mw-navigation", "#mw-head", "#mw-panel", "#mw-page-base",
    "#mw-head-base", "#catlinks", "#footer", ".navbox", ".ambox",
    ".mw-editsection", ".mw-indicators", ".sistersitebox",
    ".refbegin", "#toc",                       # Table of contents (optional — remove if you want it)
    ".mw-empty-elt", "#coordinates",

    # Cookie / GDPR banners
    "[id*='cookie']", "[class*='cookie']",
    "[id*='consent']", "[class*='consent']",
    "[id*='gdpr']", "[class*='gdpr']",
    "[id*='banner']", "[class*='banner']",
    "[id*='popup']", "[class*='popup']",

    # Ads
    "[id*='ad-']", "[class*='advertisement']",
    "[class*='sponsored']",

    # React.dev sidebar / nav
    ".toc-mobile", ".sidebar", "[data-sidebar]",

    # Generic
    "script", "style", "noscript", "iframe",
    "[aria-hidden='true']",
]

def remove_noise(soup: BeautifulSoup) -> BeautifulSoup:
    """Remove boilerplate elements. Leaves article body intact."""
    # Remove HTML comments
    for comment in soup.find_all(string=lambda t: isinstance(t, Comment)):
        comment.extract()

    for selector in NOISE_SELECTORS:
        for el in soup.select(selector):
            el.decompose()

    return soup


# ─────────────────────────────────────────────────────────────
# STEP 5 — Extract main content area
# ─────────────────────────────────────────────────────────────
MAIN_CONTENT_SELECTORS = [
    # Most specific first
    "main[id]", "article",
    "#mw-content-text",          # Wikipedia
    "#bodyContent",              # Wikipedia fallback
    "main",
    "[role='main']",
    ".main-content", ".content", ".post-content",
    "#content",
]

def extract_main(soup: BeautifulSoup) -> BeautifulSoup:
    """Try to isolate just the main content area."""
    for selector in MAIN_CONTENT_SELECTORS:
        el = soup.select_one(selector)
        if el and len(el.get_text(strip=True)) > 500:
            return el
    # Fallback: return body
    return soup.find("body") or soup


# ─────────────────────────────────────────────────────────────
# STEP 6 — Post-process Markdown text
# ─────────────────────────────────────────────────────────────
def clean_markdown_text(text: str) -> str:
    """Final cleanup pass on the Markdown string."""

    # Remove lines that are just bracket/link noise
    lines = text.splitlines()
    cleaned = []
    for line in lines:
        stripped = line.strip()
        # Skip lines that are purely navigation artifacts
        if re.match(r'^\[edit\]$|^\[hide\]$|^\[show\]$|^\[±\]$', stripped):
            continue
        if re.match(r'^Retrieved from', stripped):
            continue
        if re.match(r'^This page was last edited', stripped):
            continue
        if re.match(r'^Privacy policy|^Terms of Use|^Cookie policy', stripped):
            continue
        cleaned.append(line)

    text = "\n".join(cleaned)

    # Collapse 3+ blank lines → 2
    text = re.sub(r'\n{3,}', '\n\n', text)

    # Fix escaped underscores inside math that break LaTeX
    # e.g. $R\_azimuth$ → $R_azimuth$
    def fix_math_escapes(m):
        return m.group(0).replace(r'\_', '_').replace(r'\^', '^')

    text = re.sub(r'\$\$.*?\$\$', fix_math_escapes, text, flags=re.DOTALL)
    text = re.sub(r'\$[^$\n]+\$', fix_math_escapes, text)

    return text.strip()


# ─────────────────────────────────────────────────────────────
# Token counter
# ─────────────────────────────────────────────────────────────
def count_tokens(text: str, model: str = "gpt-4o-mini") -> int:
    enc = tiktoken.encoding_for_model(model)
    return len(enc.encode(text))


# ─────────────────────────────────────────────────────────────
# MAIN SCRAPE FUNCTION
# ─────────────────────────────────────────────────────────────
async def scrape_url(page, entry: dict) -> dict:
    url      = entry["url"]
    filename = entry["filename"]
    selector = entry.get("wait_for_selector")
    timeout  = 30000  # 30s

    print(f"\n{'─'*60}")
    print(f"📡 Scraping : {url}")

    try:
        start = time.time()

        # Navigate and wait for network to settle
        await page.goto(url, wait_until="domcontentloaded", timeout=timeout)

        # Wait for specific selector if given (handles JS-rendered pages)
        if selector:
            try:
                await page.wait_for_selector(selector, timeout=timeout)
            except Exception:
                print(f"  ⚠  Selector '{selector}' not found — using page as-is")

        # Extra small pause for any lazy-loaded content
        await asyncio.sleep(1.5)

        # Get fully rendered HTML
        html = await page.content()
        elapsed = round(time.time() - start, 2)

        # ── Parse ───────────────────────────────────────────
        soup = BeautifulSoup(html, "lxml")

        # Pipeline: math → code → images → noise → extract → convert
        soup = replace_math_elements(soup)
        soup = tag_code_blocks(soup)
        soup = process_images(soup, url)
        soup = remove_noise(soup)
        main = extract_main(soup)

        # ── Convert HTML → Markdown ─────────────────────────
        raw_md = md(
            str(main),
            heading_style="ATX",          # ## style headings
            bullets="-",                  # - for bullet lists
            # NOTE: do NOT pass both strip= and convert= — markdownify rejects that.
            # script/style are already removed by remove_noise() above.
            strip=["script", "style", "nav", "header", "footer"],
        )

        # ── Post-process ────────────────────────────────────
        cleaned_md = clean_markdown_text(raw_md)

        # ── Token counts ────────────────────────────────────
        tokens_clean = count_tokens(cleaned_md)
        tokens_raw   = count_tokens(raw_md)

        print(f"  ✅ Done in {elapsed}s")
        print(f"  Cleaned : {len(cleaned_md):>8,} chars | {tokens_clean:>7,} tokens")
        print(f"  Raw     : {len(raw_md):>8,} chars | {tokens_raw:>7,} tokens")

        # ── Save cleaned output ──────────────────────────────
        clean_path = os.path.join(OUTPUT_DIR, f"{filename}.md")
        raw_path   = os.path.join(OUTPUT_DIR, f"{filename}_raw.md")

        header = (
            f"<!-- source: {url} -->\n"
            f"<!-- scraped: {time.strftime('%Y-%m-%d %H:%M:%S')} -->\n"
            f"<!-- tokens: {tokens_clean} -->\n\n"
        )
        with open(clean_path, "w", encoding="utf-8") as f:
            f.write(header + cleaned_md)

        with open(raw_path, "w", encoding="utf-8") as f:
            f.write(
                f"<!-- source: {url} -->\n"
                f"<!-- scraped: {time.strftime('%Y-%m-%d %H:%M:%S')} -->\n"
                f"<!-- tokens: {tokens_raw} -->\n\n"
                + raw_md
            )

        print(f"  📄 {clean_path}")
        print(f"  📄 {raw_path}")

        return {
            "filename": filename,
            "url": url,
            "success": True,
            "elapsed_sec": elapsed,
            "tokens_clean": tokens_clean,
            "tokens_raw": tokens_raw,
        }

    except Exception as e:
        print(f"  ❌ Error: {e}")
        return {"filename": filename, "url": url, "success": False, "error": str(e)}


# ─────────────────────────────────────────────────────────────
# ENTRY POINT
# ─────────────────────────────────────────────────────────────
async def main():
    print("=" * 60)
    print("  Playwright Scraper — Full-Featured")
    print(f"  Output folder : {OUTPUT_DIR}/")
    print("=" * 60)

    results = []

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(
            viewport={"width": 1280, "height": 900},
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/125.0.0.0 Safari/537.36"
            ),
            java_script_enabled=True,
            locale="en-US",
        )

        for entry in URLS:
            page = await context.new_page()
            result = await scrape_url(page, entry)
            results.append(result)
            await page.close()

        await browser.close()

    # ── Summary ───────────────────────────────────────────────
    print(f"\n{'='*60}")
    print("  SUMMARY")
    print(f"{'='*60}")
    print(f"{'File':<25} {'Time':>7}  {'Clean tokens':>13}  {'Raw tokens':>11}")
    print(f"{'─'*25} {'─'*7}  {'─'*13}  {'─'*11}")
    for r in results:
        if r.get("success"):
            print(
                f"{r['filename']:<25} "
                f"{r['elapsed_sec']:>6}s  "
                f"{r['tokens_clean']:>13,}  "
                f"{r['tokens_raw']:>11,}"
            )
        else:
            print(f"{r['filename']:<25}  ❌  {r.get('error','')}")

    print(f"\n✅ All outputs saved to: {OUTPUT_DIR}/")
    print("   Compare folders:")
    print("     results/            ← Crawl4AI v1")
    print("     results_crawl4ai/   ← Crawl4AI v2 (improved)")
    print("     results_spider/     ← spider-rs")
    print("     results_playwright/ ← Playwright (this script)")


if __name__ == "__main__":
    asyncio.run(main())
