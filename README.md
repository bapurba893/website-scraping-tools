# 🕷️ Website Scraping Tools — Comparison Demo

A hands-on comparison of four popular web scraping tools, evaluated for their ability to produce clean, structured Markdown output suitable for downstream RAG (Retrieval-Augmented Generation) pipelines and document processing workflows.

---

## 🛠️ Tools Compared

| Tool | Language | Type | License |
|---|---|---|---|
| [Crawl4AI](https://github.com/unclecode/crawl4ai) | Python | Async, headless browser | MIT |
| [Spider](https://github.com/spider-rs/spider) | Python (Rust core) | Ultra-fast crawler | MIT |
| [Puppeteer](https://pptr.dev/) | Node.js | Headless Chrome | Apache 2.0 |
| [Playwright](https://playwright.dev/) | Python | Headless Chrome/Firefox/WebKit | Apache 2.0 |

---

## 📁 Project Structure

```
website-scraping-tools/
│
├── test_crawl4ai.py          # Crawl4AI scraper with PruningContentFilter
├── test_spider.py            # Spider-rs scraper with single-page limit
├── test_puppeteer.js         # Puppeteer basic scraper
├── test_puppeteer_full.js    # Puppeteer full-featured scraper
├── test_playwright.py        # Playwright scraper (math, images, code)
│
├── package.json              # Node.js dependencies (Puppeteer, Turndown)
├── package-lock.json
│
├── results/                  # Crawl4AI outputs
├── results_spider/           # Spider outputs
├── results_playwright/       # Playwright outputs
│
└── README.md
```

> **Note:** `results_*/` folders are excluded from Git via `.gitignore` since output files can be large. Run the scripts locally to generate them.

---

## ⚙️ Setup & Installation

### Python tools (Crawl4AI, Spider, Playwright)

```bash
pip install crawl4ai
pip install spider-client
pip install playwright markdownify tiktoken beautifulsoup4 lxml
playwright install chromium
```

### Node.js tools (Puppeteer)

```bash
npm install
```

---

## 🚀 How to Run

Each script scrapes a set of test URLs and saves the output as Markdown files in its results folder.

### Crawl4AI
```bash
python test_crawl4ai.py
# Output → results/
```

### Spider
```bash
python test_spider.py
# Output → results_spider/
```

### Playwright
```bash
python test_playwright.py
# Output → results_playwright/
```

### Puppeteer
```bash
node test_puppeteer_full.js
# Output → results_playwright/   (same folder for easy comparison)
```

---

## 📊 Benchmark Results

Tests were run on a real-world technical/scientific webpage containing:
- Long-form article content
- Mathematical formulas (LaTeX)
- Images with captions
- Tables
- Code references and structured headings

### File & Token Stats

| Metric | Crawl4AI | Spider | Puppeteer | Playwright |
|---|---|---|---|---|
| File size | 96 KB | **153 KB** | 102 KB | 99 KB |
| Line count | 368 | 1,774 | 689 | 573 |
| Approx. tokens | ~24,000 | ~37,600 | ~25,500 | ~24,700 |
| Token overhead | baseline | **+57% 🔴** | +6% | +3% |

### Content Cleanliness

| Issue | Crawl4AI | Spider | Puppeteer | Playwright |
|---|---|---|---|---|
| JavaScript code in output | ✅ None | ❌ Yes | ✅ None | ✅ None |
| Navigation menus included | ✅ No | ❌ Yes | ✅ No | ✅ No |
| Footer / cookie banners | ✅ No | ❌ Yes | ✅ No | ✅ No |
| Raw HTML leaking | ✅ None | ✅ None | ❌ Yes | ✅ None |
| Duplicate content | ✅ No | ✅ No | ✅ No | ⚠️ Math duplicated |

### Math / LaTeX Handling

| Aspect | Crawl4AI | Spider | Puppeteer | Playwright |
|---|---|---|---|---|
| Math preserved? | ❌ Completely lost | ❌ Completely lost | ✅ **Best** | ⚠️ Partial |
| Display math block count | 0 | 0 | **39** | 22 (duplicated) |
| Math format | Plain text | Plain text | `$${\displaystyle ...}$$` | `$...$` inline |
| Renders in VS Code | N/A | N/A | ✅ Yes | ❌ KaTeX errors |

### Image Handling

| Aspect | Crawl4AI | Spider | Puppeteer | Playwright |
|---|---|---|---|---|
| Images as `![alt](url)` | ❌ None | ✅ 58 | ⚠️ 2 | ✅ 11 |
| Absolute URLs | — | ⚠️ Mixed | ⚠️ Relative | ✅ Yes |
| Right balance for RAG | ❌ | ⚠️ Too many | ⚠️ Too few | ✅ |

### Document Structure

| Aspect | Crawl4AI | Spider | Puppeteer | Playwright |
|---|---|---|---|---|
| Heading hierarchy | ✅ 67 headings | ✅ 69 headings | ✅ 67 headings | ✅ 67 headings |
| Tables → Markdown | ⚠️ Artifacts | ✅ Better | ❌ Raw HTML | ✅ Clean |
| Lists preserved | ✅ | ✅ | ✅ | ✅ |

### RAG Pipeline Suitability

| Criterion | Crawl4AI | Spider | Puppeteer | Playwright |
|---|---|---|---|---|
| Noise-free text | ✅ Best | ❌ Worst | ✅ Good | ✅ Good |
| Math fidelity | ❌ Lost | ❌ Lost | ✅ Best | ⚠️ Doubled |
| Token efficiency | ✅ Best | ❌ Worst | ✅ Good | ✅ Good |
| Image context | ❌ None | ⚠️ Too many | ⚠️ Too few | ✅ Best |
| Table quality | ⚠️ Artifacts | ✅ OK | ❌ Raw HTML | ✅ Clean |
| **Overall RAG score** | ⭐⭐⭐⭐ | ⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐½ |

---

## 🐛 Known Issues Found

| Tool | Issue |
|---|---|
| **Crawl4AI** | Math completely stripped by `PruningContentFilter`; needs a separate math extraction step |
| **Spider** | Dumps full page JavaScript, navigation menus, and JSON-LD schema into output |
| **Puppeteer** | Leaks raw `<table>` HTML for warning/notice boxes; captures very few images |
| **Playwright** | Math formulas are duplicated (each rendered twice); `\*` in LaTeX causes KaTeX errors in VS Code preview |

---

## 🏆 Verdict

| Category | Winner |
|---|---|
| Cleanest output for RAG | 🥇 Crawl4AI |
| Best math preservation | 🥇 Puppeteer |
| Best image handling | 🥇 Playwright |
| Best token efficiency | 🥇 Crawl4AI |
| Worst overall (too noisy) | 🔴 Spider |
| Best for math/science pages | 🥇 Puppeteer |
| Best for general web pages | 🥇 Playwright *(after dedup-math fix)* |

### Recommendations

- **For non-math / general pages** → Use **Playwright** (fix the duplicate-math bug with a one-line dedup regex)
- **For math-heavy / scientific pages** → Use **Puppeteer** (best LaTeX preservation with `$$...$$` display blocks)
- **For fast, token-efficient pipelines** → Use **Crawl4AI** (no browser overhead, cleanest output, add a separate math extractor)
- **Drop Spider** — no quality advantage, 57% more token noise

---

## 🔮 Next Steps

- [ ] Fix Playwright duplicate-math bug
- [ ] Add math extraction to Crawl4AI pipeline
- [ ] Integrate best tool into the main RAG pipeline
- [ ] Evaluate Puppeteer vs Playwright on JS-heavy single-page apps (SPAs)

---

## 📄 License

This comparison demo is for internal evaluation purposes.  
Each tool is subject to its own open-source license (see links in the Tools table above).
