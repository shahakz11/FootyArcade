# Stitch Loop SEO, GEO & Growth MCP Setup — Playmaker (`playmaker.best`)

This guide documents the **Stitch Loop** remote MCP servers and integrations configured for Playmaker (`playmaker.best`) in workspace `5c6ca891-cb56-469d-beab-7ca392b1de05` (pinned in [`.stitch.json`](../.stitch.json)).

---

## 1. Active SEO, GEO & Growth MCPs in Stitch Loop

| Provider ID | Display Name | Endpoint / Type | State | Role for `playmaker.best` |
| --- | --- | --- | --- | --- |
| `seo-aeo-geo-mcp` | SEO AEO GEO Audit MCP | `https://seoaeogeo.app/mcp` (`MCP_REMOTE`) | **ACTIVE** | Audits public pages for SEO, AEO & GEO compliance across ChatGPT, Google AI Overviews, Perplexity, and Claude crawlers with prioritized fix packs. |
| `google-search-console-mcp` | Google Search Console MCP | `https://searchconsole.googleapis.com/mcp` (`MCP_REMOTE`) | **ACTIVE** | Live Search Console queries (clicks, impressions, CTR, position, including `GENERATIVE_AI` scope) across EN (`/`) and ES (`/es/`). |
| `google-analytics-data-mcp` | Google Analytics 4 Data MCP | `https://analyticsdata.googleapis.com/mcp/v1` (`MCP_REMOTE`) | **ACTIVE** | GA4 standard & realtime reports, AI-referral traffic (`chatgpt.com`, `perplexity.ai`), landing-page engagement, and funnels. |
| `google-analytics-admin-mcp` | Google Analytics 4 Admin MCP | `https://analyticsadmin.googleapis.com/mcp` (`MCP_REMOTE`) | **ACTIVE** | GA4 property metadata, data streams, key events, custom dimensions/metrics, and annotations. |
| `FIRECRAWL` | Firecrawl | Composio | **ACTIVE** | Crawls, maps, and scrapes competitor sites and verifies AI-crawler extraction of Playmaker routes. |
| `EXA` | Exa | Composio | **ACTIVE** | Semantic web discovery for football trivia competitors, backlink prospects, and off-site mentions. |
| `web_search` / `vertex-search-mcp` | Web Search & Vertex AI Search | Built-in / `discoveryengine.googleapis.com/mcp` | **ACTIVE** | Live SERP discovery and search grounding. |
| `youtube-video-intel` / `instagram-video-intel` | Playmaker YouTube & Instagram MCPs | Cloud Run (`europe-west3`) | **ACTIVE** | Video growth & Shorts/Reels performance intelligence. |

---

## 2. Registered / Catalog Connections Awaiting 1-Click OAuth

Complete OAuth for any of these in Stitch Loop (via the Stitch Loop Connections UI or `stitch connect <providerId>`):

| Provider ID | Display Name | Endpoint / Type | Why Connect It |
| --- | --- | --- | --- |
| `squirrelscan-seo-mcp` | Squirrelscan Technical SEO Crawler MCP | `https://mcp.squirrelscan.com/mcp` (`AUTH_PENDING`) | Multi-page live technical crawls: broken links, canonicals, EN/ES `hreflang` parity, JSON-LD entity graph (`list_entities`, `compare_audits`). Free tier: 500 credits/mo. |
| `c73bf3e7-3f50-4a29-82b2-fc130f16a85a` | Perplexity | `https://api.perplexity.ai/mcp` (`UNAUTHENTICATED`) | Live Perplexity citation checks for EN & ES football trivia queries (directly tracks GEO share-of-voice). |
| `308baf8e-b026-459b-b4a6-b93066c14806` | DataForSEO | `https://mcp.dataforseo.com/v3/mcp` (`UNAUTHENTICATED`) | Pay-as-you-go SERP rankings, EN/ES keyword search volume, and backlink profiles. |
| `BING_WEBMASTER_TOOLS` | Bing Webmaster Tools | Stitch Catalog (`COMPOSIO`) | Indexing & crawl signals for **Bing Copilot** and **ChatGPT Search**. |
| `REDDIT` | Reddit | Stitch Catalog (`COMPOSIO`) | Tracks off-site football trivia community mentions and authority signals (see [`GEO-ANALYSIS.md`](../GEO-ANALYSIS.md) §3.4). |
| `MICROSOFT_CLARITY` | Microsoft Clarity | Stitch Catalog (`COMPOSIO`) | Session UX, rage-clicks, and scroll depth for gameplay retention. |

---

## 3. Managing Connections via Stitch CLI (`@google/stitch`)

> Stitch Loop workspace APIs require OAuth (`stitch login` locally, or `STITCH_ACCESS_TOKEN`).

```bash
# Enable Stitch Loop commands
npx -y @google/stitch enable loop

# List all connected and available providers in the workspace
npx -y @google/stitch connect --list --connected -w 5c6ca891-cb56-469d-beab-7ca392b1de05

# Authorize a built-in catalog integration via browser OAuth
npx -y @google/stitch connect BING_WEBMASTER_TOOLS -w 5c6ca891-cb56-469d-beab-7ca392b1de05
npx -y @google/stitch connect REDDIT -w 5c6ca891-cb56-469d-beab-7ca392b1de05

# Register a custom remote MCP server
npx -y @google/stitch create connection -w 5c6ca891-cb56-469d-beab-7ca392b1de05 --json '{
  "providerId": "my-remote-mcp",
  "displayName": "My Remote MCP",
  "serverUri": "https://example.com/mcp",
  "type": "MCP_REMOTE",
  "category": "MARKETING",
  "authType": "NONE"
}'
```

---

## 4. Recommended Stitch Loop Objectives & Audit Prompts

### Weekly SEO & GEO Loop Prompt
> Using `google-search-console-mcp`, `google-analytics-data-mcp`, `seo-aeo-geo-mcp`, and `squirrelscan-seo-mcp`:
> 1. Pull 28-day vs previous 28-day GSC performance for `playmaker.best` (`/` EN and `/es/` ES), highlighting queries in positions 4–15 with >200 impressions and any `GENERATIVE_AI` click trends.
> 2. Pull GA4 sessions and engagement rate from AI referrers (`chatgpt.com`, `perplexity.ai`, `claude.ai`, `copilot.microsoft.com`, `gemini.google.com`).
> 3. Run `seo-aeo-geo-mcp` against `https://playmaker.best/`, `https://playmaker.best/es/`, and `https://playmaker.best/llms.txt` and propose PRs for any crawlability, schema, or citability gaps.
> 4. When `squirrelscan-seo-mcp` is authorized, run `compare_audits` and `list_entities` to catch any JSON-LD or `hreflang` regressions across the 516 canonical URLs.
