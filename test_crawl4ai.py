import asyncio
import time
import os
import re
from crawl4ai import AsyncWebCrawler, CrawlerRunConfig
from crawl4ai.markdown_generation_strategy import DefaultMarkdownGenerator
from crawl4ai.content_filter_strategy import PruningContentFilter
import tiktoken
import webbrowser
import os

os.makedirs("results", exist_ok=True)

# ── Token counter ─────────────────────────────────────────────────────────────
def count_tokens(text: str) -> int:
    encoding = tiktoken.encoding_for_model("gpt-4o-mini")
    return len(encoding.encode(text))


# ── Post-processing: clean Markdown for RAG pipeline ─────────────────────────
def clean_markdown(md: str) -> str:
    # 1. Remove LaTeX display math ONLY (specific, not broad)
    md = re.sub(r'\{\\displaystyle[^}]*\}', '', md)
    md = re.sub(r'\{\\textstyle[^}]*\}', '', md)
    md = re.sub(r'\{\\mathit[^}]*\}', '', md)

    # 2. Remove nav chrome lines
    md = re.sub(
        r'^\[?(Jump to|Skip to)\s+\w+\]?.*$', '',
        md, flags=re.MULTILINE | re.IGNORECASE
    )

    # 3. Remove "Copy pageCopy" UI artifacts
    md = re.sub(r'^Copy\s*(page)?\s*Copy.*$', '', md, flags=re.MULTILINE | re.IGNORECASE)

    # 4. Remove Wikipedia maintenance banners — LINE BY LINE (no DOTALL!)
    banner_patterns = [
        r'This article (needs|has|may|contains|is)',
        r'Please help.*improve',
        r'Learn how and when to remove',
        r'Unsourced material may be challenged',
    ]
    lines = md.splitlines()
    cleaned_lines = []
    for line in lines:
        skip = any(re.search(p, line, re.IGNORECASE) for p in banner_patterns)
        if not skip:
            cleaned_lines.append(line)
    md = '\n'.join(cleaned_lines)

    # 5. Remove Wikipedia footer junk (categories, hidden categories, retrieved from)
    md = re.sub(r'^(Retrieved from|Hidden categories:|Category:).*$', '', md, flags=re.MULTILINE | re.IGNORECASE)

    # 6. Remove lines that are only a bare markdown link [text](url)
    md = re.sub(r'^\[([^\]]+)\]\([^)]+\)\s*$', '', md, flags=re.MULTILINE)

    # 7. Collapse 3+ blank lines → max 2
    md = re.sub(r'\n{3,}', '\n\n', md)

    # 8. Strip trailing whitespace per line
    md = '\n'.join(line.rstrip() for line in md.splitlines())

    return md.strip()


# ── Crawler config ─────────────────────────────────────────────────────────────
def get_crawler_config() -> CrawlerRunConfig:
    return CrawlerRunConfig(
        markdown_generator=DefaultMarkdownGenerator(
            content_filter=PruningContentFilter(
                threshold=0.48,
                threshold_type="fixed",
                min_word_threshold=0
            )
        )
    )


# ── Per-URL scrape ─────────────────────────────────────────────────────────────
async def test_url(url: str, filename: str):
    start = time.time()
    config = get_crawler_config()

    async with AsyncWebCrawler() as crawler:
        result = await crawler.arun(url=url, config=config)

    elapsed = round(time.time() - start, 2)

    raw_md   = result.markdown.fit_markdown or ""
    clean_md = clean_markdown(raw_md)

    # Save cleaned output (feeds into your RAG pipeline)
    clean_path = f"results/{filename}.md"
    with open(clean_path, "w", encoding="utf-8") as f:
        f.write(clean_md)

    webbrowser.open(f"file:///{os.path.abspath(clean_path)}")

    # Save raw output for comparison
    raw_path = f"results/{filename}_raw.md"
    with open(raw_path, "w", encoding="utf-8") as f:
        f.write(raw_md)

    raw_tokens   = count_tokens(raw_md)
    clean_tokens = count_tokens(clean_md)
    reduction    = round((1 - clean_tokens / raw_tokens) * 100, 1) if raw_tokens else 0

    print(f"\n{'='*60}")
    print(f"URL     : {url}")
    print(f"Time    : {elapsed}s")
    print(f"Raw     : {len(raw_md):,} chars | {raw_tokens:,} tokens  → {raw_path}")
    print(f"Cleaned : {len(clean_md):,} chars | {clean_tokens:,} tokens  → {clean_path}")
    print(f"Noise removed : {reduction}%")

    return {
        "url": url,
        "filename": filename,
        "time_s": elapsed,
        "raw_tokens": raw_tokens,
        "clean_tokens": clean_tokens,
        "reduction_pct": reduction,
    }


# ── Main ──────────────────────────────────────────────────────────────────────
async def main():
    urls = [
        ("https://tripsica.com/", "tripsica_com")
                                  
    ]

    results = []
    for url, filename in urls:
        r = await test_url(url, filename)
        results.append(r)

    # Summary table
    print(f"\n{'='*60}")
    print(f"{'SUMMARY':^60}")
    print(f"{'='*60}")
    print(f"{'Site':<22} {'Time':>6} {'Raw tok':>9} {'Clean tok':>10} {'Reduction':>10}")
    print(f"{'-'*60}")
    for r in results:
        print(f"{r['filename']:<22} {r['time_s']:>5}s {r['raw_tokens']:>9,} {r['clean_tokens']:>10,} {r['reduction_pct']:>9}%")


asyncio.run(main())