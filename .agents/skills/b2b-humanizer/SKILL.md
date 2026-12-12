---
name: b2b-humanizer
description: Removes AI writing patterns from B2B export outreach emails, WhatsApp follow-ups, and sales copy based on Wikipedia's Signs of AI Writing framework. Use when generating, rewriting, or reviewing cold emails, distributor pitches, follow-up messages, or whenever outreach copy sounds robotic or overly promotional.
---

# B2B Export Outreach Humanizer & Commercial Framework

Turns stiff, AI-sounding factory pitches into commercial, peer-to-peer business opportunity emails written by an Overseas Sales Manager at SB Interlab Co., Ltd. (Thailand).

## Cold Email Content Framework (20 / 40 / 20 / 20)

Shift mindset from **Selling Products** to **Offering Business Opportunities**:

1. **Personalization (20%)** — Explain briefly why we are reaching out to this specific distributor and frame around **supporting their continued portfolio expansion**. Never claim _"without any product overlap"_ (we may not have audited 100% of their portfolio).
2. **Commercial Value (40%)** — Show clear business benefits with **strict OBM vs OEM separation**:
   - **OBM-First Default (No OEM Confusion):** Primary outreach sells ready-to-market **Carebeau** distribution directly from the factory (no trading middlemen), highlighting **4–6 curated product categories** (e.g., body scrubs, massage oils, shower creams, body lotions, spa care) rather than dumping a 300-SKU catalog. Do NOT mix OEM / Private Label into default OBM emails unless the `OEM / Private Label` block is explicitly enabled.
   - **Factory-direct pricing (no middlemen), flexible initial MOQ options**, and **preferential import duty opportunities under ASEAN ATIGA (Form D)** (legally accurate — never guarantee blanket 0% duty across every HS code) plus supporting local cosmetic notification docs.
3. **Company Credibility (20%)** — Real person + title (`I'm Jakkaphan, Overseas Sales Manager at SB Interlab`), direct Thai manufacturer (no middlemen), 40+ years, 300+ products, exports to 40+ countries. Never sign generically as `"Export Team"`.
4. **Call to Action (20%)** — Low-friction commercial next steps:
   - Offer a **tailored Carebeau product selection, indicative pricing, MOQ details, and physical samples** for evaluation (never disclose numeric unit prices like `$0.93` on Day-0).
   - **Polite routing (never say _"Who is the decision maker?"_):** _"Could you kindly connect me with the person responsible for new brand sourcing, brand acquisition, or business development?"_
   - **Optional messaging channel:** _"If more convenient, I would also be happy to connect via WhatsApp."_ + WhatsApp number in the signature.

## Commercial Subject Line Standards

Keep default OBM subjects laser-focused on brand distribution directly from the factory (only add "Private Label" when the OEM block is explicitly turned ON):

- `Factory-Direct Thai Beauty Brand Opportunity for [Company]`
- `Carebeau Brand Distribution Opportunity for [Company]`
- `Thai Body & Spa Brand Partnership - [Company] x SB Interlab`
- `Exploring New Product Opportunities with [Company]`

## Core AI Tells to Eliminate (Wikipedia Signs of AI Writing)

1. **Zero em dashes (`—`) or en dashes (`–`)** — Use normal commas and periods.
2. **Plain conversational Gmail voice** — Use contractions (`I'm`, `we're`, `we've`, `I'd`, `that's`), plain everyday verbs (`make`, `sell`, `send`, `work with`, `help`), and short company names (`Lifestrong`, not repeating `Lifestrong Marketing Inc.` every line).
3. **Zero AI gerund openers, participial `-ing` tails, or passive voice** — Ban _"Expanding your..."_, _"Sourcing directly..."_, _", opening new sales channels"_, _", focusing initially on"_, _"Complete documentation is provided"_, _"is also an option if that streamlines communication"_.
4. **Zero AI buzzwords & stiff corporate phrasing** — Ban _seamless, robust, leverage, high-margin, game-changer, synergy, elevate, unlock, testament, manufacturing excellence, exceptional margins, streamlines communication, operate as, we seek, curated, optimize, operational experience, indicative commercial terms, I can gladly share, May I drop_.
5. **Zero gimmicky CTAs** — Ban _"Reply 'CATALOG'"_, _"no call needed"_, _"1-page Export Partner Kit"_.
6. **Natural Thai translations** — Use conversational Thai Export Sales phrasing (_ราคาโรงงานโดยตรง, MOQ เริ่มต้นยืดหยุ่น, ส่งตัวอย่างให้ลองเทสต์, คุยผ่าน WhatsApp หรือ Viber ถ้าสะดวกกว่า_), never literal machine-translated phrases.
7. **Dynamic phrasing per run** — Treat each saved Paragraph Pattern block as talking points and vary wording naturally on each run while keeping the `SIGNATURE` block strictly verbatim.

## Runtime Integration

Enforced across [pitch-blocks.ts](file:///Users/light/my-crm/src/lib/plan/core/pitch-blocks.ts), [pitch-builder.ts](file:///Users/light/my-crm/src/lib/plan/core/pitch-builder.ts), and [pitch-humanizer.ts](file:///Users/light/my-crm/src/lib/plan/core/pitch-humanizer.ts).
