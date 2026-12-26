# SEO, GEO & Growth MCP Setup Guide — Playmaker (`playmaker.best`)

This guide documents the recommended third-party Model Context Protocol (MCP) servers for running recurring **SEO**, **GEO (Generative Engine Optimization)**, and **Growth Analytics** audits on [playmaker.best](https://playmaker.best).

> **Already available in this workspace:**
> - **Chrome DevTools MCP (`chrome-devtools-plugin`)**: Single-page live `lighthouse_audit`, Core Web Vitals, DOM/CSS inspection, and network traces.
> - **Google Search Console service account**: Referenced in [`scripts/gsc_audit.py`](../scripts/gsc_audit.py) (`footyarcade-gsc-sa.json`).

---

## 1. Recommended MCP Stack

### Core SEO & Technical Audits

| MCP Server | Purpose for `playmaker.best` | Transport | Cost / Auth |
| --- | --- | --- | --- |
| [`AminForou/mcp-gsc`](https://github.com/AminForou/mcp-gsc) (`mcp-search-console`) | 21+ GSC tools: search analytics (clicks, impressions, CTR, position), URL inspection, sitemap status, keyword cannibalization, and content gap analysis across all 516 EN/ES canonical URLs. | Local `stdio` (`uvx`) or self-hosted HTTP/SSE | Free — reuses `footyarcade-gsc-sa.json` or Google OAuth |
| [`googleanalytics/google-analytics-mcp`](https://github.com/googleanalytics/google-analytics-mcp) (`analytics-mcp`, **Official Google**) | 13 GA4 tools: acquisition channels, AI-referral traffic (`chatgpt.com`, `perplexity.ai`), landing-page engagement, realtime users, and funnels. | Local `stdio` (`pipx`/`uvx`) **or** Streamable HTTP (`--transport http`) | Free — Google ADC / OAuth (`analytics.readonly`) |
| [`squirrelscan`](https://squirrelscan.com/learn/seo-mcp-server) | Multi-page live technical crawls (broken links, canonicals, EN/ES `hreflang` parity, JSON-LD, crawl depth). Complements single-page Lighthouse audits. | Hosted HTTP (`https://mcp.squirrelscan.com/mcp`) **or** local `stdio` (`squirrel mcp`) | Free locally; hosted free tier = 500 credits/mo |
| [`dataforseo/mcp-server-typescript`](https://github.com/dataforseo/mcp-server-typescript) (**Official DataForSEO**) | Live SERP rankings, EN & ES football trivia keyword volumes, backlink profiles, and competitor gap analysis without a monthly SaaS subscription. | Hosted HTTP (`https://mcp.dataforseo.com/v3/mcp`, OAuth 2.0) **or** local `stdio` (`npx -y dataforseo-mcp-server`) | Pay-as-you-go API credits ($1 free starter credit) |

### GEO & Live AI Search Visibility

Targets the remaining 9/100 GEO headroom identified in [`GEO-ANALYSIS.md`](../GEO-ANALYSIS.md) (live AI citations, off-site entity footprint, and AI crawler extraction):

| MCP Server | Purpose for `playmaker.best` | Transport | Cost / Auth |
| --- | --- | --- | --- |
| [`Auriti-Labs/geo-optimizer-skill`](https://github.com/Auriti-Labs/geo-optimizer-skill) (`geo-mcp`) | Automated GEO audit & monitoring (`llms.txt`, AI-bot `robots.txt` access, citability scoring, structured data, diff tracking). *(Alternative: [`OrtaMarco/seo-geo-mcp-server`](https://github.com/OrtaMarco/seo-geo-mcp-server).)* | Local `stdio` (`geo-mcp`) | Free & open-source (optional LLM key for citation probes) |
| [`perplexityai/modelcontextprotocol`](https://github.com/perplexityai/modelcontextprotocol) (**Official Perplexity**) | Live Perplexity citation checks for EN & ES football trivia queries to track whether `playmaker.best` is cited and which competitors appear. | **Hosted HTTP** (`https://api.perplexity.ai/mcp`) or local `stdio` | Perplexity account or `PERPLEXITY_API_KEY` |
| [`firecrawl/firecrawl-mcp-server`](https://github.com/firecrawl/firecrawl-mcp-server) (**Official Firecrawl**) | Crawl, map, scrape, and monitor competitor pages and verify how AI extraction pipelines parse `playmaker.best`. | Local `stdio` (`npx -y firecrawl-mcp@latest`) or hosted | Free tier (keyless for basic scrape/search) or `FIRECRAWL_API_KEY` |
| [`tavily-ai/tavily-mcp`](https://github.com/tavily-ai/tavily-mcp) or [`@brave/brave-search-mcp-server`](https://github.com/brave/brave-search-mcp-server) (**Official**) | Track off-site brand mentions (Reddit, football trivia roundups, Wikidata/Wikipedia) and timely fixture hooks. | Hosted HTTP or local `stdio` (`npx`) | Free tiers (`TAVILY_API_KEY` or `BRAVE_API_KEY`) |

---

## 2. Ready-to-Paste `mcp_config.json` Templates

### Option A — Hosted Remote HTTP Servers (Zero Local Install)

```json
{
  "mcpServers": {
    "perplexity": {
      "url": "https://api.perplexity.ai/mcp"
    },
    "dataforseo": {
      "url": "https://mcp.dataforseo.com/v3/mcp"
    },
    "squirrelscan": {
      "url": "https://mcp.squirrelscan.com/mcp"
    }
  }
}
```

### Option B — Local `stdio` Servers (GSC, GA4, GEO & Firecrawl)

```json
{
  "mcpServers": {
    "gsc": {
      "command": "uvx",
      "args": ["--from", "git+https://github.com/AminForou/mcp-gsc", "mcp-gsc"],
      "env": {
        "GOOGLE_APPLICATION_CREDENTIALS": "/path/to/footyarcade-gsc-sa.json"
      }
    },
    "google-analytics": {
      "command": "pipx",
      "args": ["run", "analytics-mcp"],
      "env": {
        "GOOGLE_APPLICATION_CREDENTIALS": "/path/to/footyarcade-gsc-sa.json"
      }
    },
    "geo-optimizer": {
      "command": "uvx",
      "args": ["--from", "geo-optimizer-skill[mcp]", "geo-mcp"]
    },
    "firecrawl": {
      "command": "npx",
      "args": ["-y", "firecrawl-mcp@latest"],
      "env": {
        "FIRECRAWL_API_KEY": "${FIRECRAWL_API_KEY}"
      }
    },
    "dataforseo-local": {
      "command": "npx",
      "args": ["-y", "dataforseo-mcp-server"],
      "env": {
        "DATAFORSEO_USERNAME": "${DATAFORSEO_USERNAME}",
        "DATAFORSEO_PASSWORD": "${DATAFORSEO_PASSWORD}"
      }
    }
  }
}
```

### Service Account Permissions Checklist (for `gsc` + `google-analytics`)

1. **Google Search Console**: Add your service account `client_email` as a **Full** (or **Restricted** for read-only) user under **Settings → Users and permissions** for `sc-domain:playmaker.best` (or `https://playmaker.best/`).
2. **Google Analytics 4**: Add the same `client_email` with the **Viewer** role under **Admin → Property → Property Access Management**.
3. **Never commit** `footyarcade-gsc-sa.json` or any API keys to git (keep credentials in `private/` or `~/.config/gcloud/`).

---

## 3. Self-Hosting `analytics-mcp` on Cloud Run (Streamable HTTP)

Google's official `analytics-mcp` supports Streamable HTTP out of the box (`--transport http`), making it easy to run alongside your existing remote MCP setup:

```bash
# Local smoke test over Streamable HTTP
pipx run analytics-mcp --transport http --host 0.0.0.0 --port 8080
```

When deploying to Cloud Run:
- Bind to `0.0.0.0:$PORT` (Cloud Run injects `PORT=8080`).
- Attach a dedicated Google Cloud service account that has **GA4 Viewer** access (no JSON key file required on Cloud Run thanks to ADC).
- Protect the endpoint with Cloud Run IAM authentication or a Bearer-token proxy/gateway (matching your `MCP_AUTH_TOKEN` pattern).

---

## 4. Weekly SEO & GEO Audit Prompts for `playmaker.best`

Once connected, paste any of these prompts directly into your MCP-enabled assistant:

### Weekly GSC + GA4 Opportunity Audit
> Using `gsc` and `google-analytics`, audit `playmaker.best` over the last 28 days vs the previous 28 days:
> 1. List the top 15 queries with position 4–15 and >200 impressions (quick-win CTR/ranking opportunities) across `/` (EN) and `/es/` (ES).
> 2. Identify any cannibalization between `/games/*`, `/leagues/*`, `/clubs/*`, `/guides/*`, and `/answers/*`.
> 3. Report GA4 sessions and engagement rate from AI referrers (`chatgpt.com`, `perplexity.ai`, `claude.ai`, `copilot.microsoft.com`, `gemini.google.com`).
> 4. Check `sitemap.xml`, `sitemap-core.xml`, and `sitemap-archive.xml` for indexing errors or excluded canonical URLs.

### Weekly GEO & Live AI Citation Benchmark
> Using `perplexity`, `geo-optimizer`, and `tavily`/`brave`:
> 1. Run these 6 test queries in Perplexity and record whether `playmaker.best` is cited and which competitors are cited:
>    - `"best free daily football trivia games"`
>    - `"2 player pass and play football trivia game online"`
>    - `"football player career path guessing game like wordle"`
>    - `"juegos diarios de trivia de fútbol gratis"`
>    - `"juego de adivinar futbolistas por sus clubes"`
>    - `"premier league daily trivia game"`
> 2. Audit `https://playmaker.best/`, `https://playmaker.best/es/`, and `https://playmaker.best/llms.txt` with `geo-optimizer` and flag any regressions against `GEO-ANALYSIS.md`.
> 3. Search Reddit and football blogs for recent mentions of `"playmaker.best"` or `"daily football trivia"` where we can build off-site authority.

### Monthly Keyword & Backlink Gap Check (`dataforseo` + `squirrelscan`)
> 1. Using `dataforseo`, compare `playmaker.best` against top football trivia competitors (`footy-tic-tac-toe`, `tiki-taka-toe`, `missing11`, `football-grid`) for EN and ES keyword gaps with >500 monthly searches and low difficulty.
> 2. Using `squirrelscan`, crawl `https://playmaker.best/` (limit 100 pages) and report any broken links, missing reciprocal `hreflang` tags, or duplicate meta descriptions.
