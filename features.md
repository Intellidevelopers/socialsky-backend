Absolutely. Below is a **full SocialSky Ads System blueprint** covering:

1. **Product Requirements Document (PRD)**
2. **Backend API architecture**
3. **Database schema**
4. **Admin moderation/review flow**
5. **React Native advertiser dashboard structure**
6. **Recommended rollout phases**
7. **Scalable billing + wallet + delivery model**

I’m structuring it like something you can hand to your **frontend engineer, backend engineer, and admin dashboard engineer** and they can build from it.

---

# 🚀 SOCIALSKY ADS SYSTEM — FULL PRODUCT + ENGINEERING BLUEPRINT

---

# 1) PRODUCT VISION

Build a **self-serve advertising platform inside SocialSky** where brands, businesses, and creators can:

* fund an **Advertiser Wallet**
* create and manage **Ad Campaigns**
* run **Feed Ads** and **Reel Ads**
* track spend, impressions, clicks, views, CTR, and remaining budget
* submit creatives for moderation
* pause/resume campaigns
* get campaign approval/rejection decisions from admin

This should behave like a lightweight **TikTok/Meta-style ads manager** with a clean mobile-first flow.

---

# 2) SCOPE OF THIS MVP

## Core features to build now

### A. Advertiser Wallet

* wallet creation
* wallet funding
* wallet balance tracking
* wallet transaction ledger
* campaign spend deduction from wallet
* refund/credit support

### B. Ad Campaigns

* campaign creation
* campaign objectives
* campaign budgets
* schedule
* targeting
* placements
* campaign status lifecycle
* pause/resume/edit

### C. Feed Ads

* sponsored posts inside feed
* image/video creative support
* CTA button support
* impression + click tracking

### D. Reel Ads

* vertical video ads in reel stream
* autoplay ad rendering
* CTA button support
* video view + click tracking

### E. Admin Moderation

* review advertiser accounts
* review creatives and campaigns
* approve / reject / request changes
* suspend abusive advertisers
* monitor spend + delivery anomalies

---

# 3) PRODUCT MENTAL MODEL

The SocialSky ads system should follow this hierarchy:

```text
Advertiser Account
   └── Advertiser Wallet
   └── Campaign
         └── Ad Group / Targeting Set
               └── Ad Creative(s)
                     └── Placement Delivery (Feed / Reels)
```

That means:

* **Wallet** = where the advertiser’s money lives
* **Campaign** = what the advertiser wants to achieve
* **Ad Group** = audience + placement + budget rules
* **Ad Creative** = the actual image/video/copy users see
* **Delivery system** = decides when/where ads appear in feed/reels

This mirrors the 3-tier structure used by platforms like [TikTok Ads](https://ads.tiktok.com?utm_source=chatgpt.com), where campaign objective sits at the campaign level, and targeting/placement/budget live below that structure. ([TikAdTools][1])

---

# 4) PRD — FEATURE-BY-FEATURE

---

# FEATURE 1: ADVERTISER WALLET

## Goal

Allow advertisers to pre-fund an account balance and spend from that balance when campaigns run.

## Why it exists

* reduces failed billing during delivery
* lets campaigns pause automatically when balance is insufficient
* makes accounting and refunds easier
* reduces fraud vs charging a card every few minutes

## User stories

### Advertiser

* I want to fund my ad wallet so I can run campaigns
* I want to see my wallet balance and transaction history
* I want campaign spend to deduct from my wallet automatically
* I want refunds/credits to reflect in wallet

### Admin

* I want to see wallet balances and funding history
* I want to issue ad credits or refunds if necessary
* I want to suspend an advertiser wallet if fraud is detected

## Wallet functions

* create advertiser wallet on advertiser onboarding
* fund wallet through payment gateway
* maintain transaction ledger
* debit wallet for ad spend
* credit wallet for refunds / promo credits
* prevent overspending beyond available balance

## Wallet states

* active
* suspended
* under_review
* closed

---

# FEATURE 2: AD CAMPAIGNS

## Goal

Allow advertisers to define how money should be spent to promote content/products/businesses.

## Campaign should include

* campaign name
* objective
* budget type (daily / lifetime)
* budget amount
* start/end date
* placements (feed, reels)
* targeting
* bid strategy (manual later, auto in MVP)
* status
* ad groups / creatives

## Campaign objectives for MVP

Start with these:

* **reach** — maximize impressions
* **traffic** — maximize clicks to destination
* **video_views** — maximize reel/feed video views
* **engagement** — maximize likes/comments/profile visits
* **app_installs** — if you add app destination campaigns later

## Campaign lifecycle

* draft
* pending_review
* approved
* active
* paused
* rejected
* completed
* out_of_budget
* ended

---

# FEATURE 3: FEED ADS

## Goal

Show sponsored ads between normal feed posts.

## Placement behavior

Ads should appear in the main SocialSky feed between organic posts.

Example:

```text
Post A
Post B
Sponsored Ad
Post C
Post D
Sponsored Ad
```

## Feed ad format

* advertiser name/logo
* sponsored label
* caption
* image or short video
* CTA button
* optional destination URL / deep link

## Best use cases

* website traffic
* product awareness
* e-commerce promotions
* app installs
* local business promotion

---

# FEATURE 4: REEL ADS

## Goal

Show sponsored vertical videos in the reels stream.

## Placement behavior

Ads should appear between organic short videos.

Example:

```text
Reel 1
Reel 2
Sponsored Reel Ad
Reel 3
Reel 4
Sponsored Reel Ad
```

## Reel ad format

* 9:16 vertical video
* sponsored label
* advertiser name/logo
* CTA button
* destination link / deep link
* autoplay
* video metrics tracking

## Best use cases

* product demos
* music promotion
* fashion/beauty
* app installs
* creator/brand campaigns

---

# 5) ADS BUSINESS RULES

---

# 5.1 Wallet funding rule

```text
Advertiser funds wallet first
↓
Money enters SocialSky business account
↓
Advertiser wallet is credited
↓
Campaign spend deducts from wallet during delivery
```

---

# 5.2 Campaign activation rule

A campaign can only go live if:

* advertiser account is approved
* wallet has enough balance
* campaign is approved
* at least one creative is approved
* campaign start date is valid
* campaign is not manually paused or rejected

---

# 5.3 Spend rule

Spend should be deducted based on delivery events.

For MVP, choose one pricing model first:

## Recommended MVP pricing model

### Feed Ads:

* CPM (cost per 1,000 impressions) or CPC

### Reel Ads:

* CPM or CPV (cost per video view)

### My recommendation

Start with **CPM** for both Feed Ads and Reel Ads because it’s simpler to implement and control.

Later add:

* CPC
* CPV
* CPA/conversion optimization

---

# 5.4 Low balance rule

If wallet balance drops below the amount needed to continue delivery:

* campaign status becomes `out_of_budget` or `paused_low_balance`
* delivery stops immediately
* advertiser sees “fund wallet to continue”

---

# 6) RECOMMENDED ADS HIERARCHY FOR SOCIALSKY

Use this structure:

## Level 1 — Advertiser

Business identity and wallet ownership

## Level 2 — Campaign

Objective + high-level budget + schedule

## Level 3 — Ad Set / Ad Group

Placement + targeting + delivery rules

## Level 4 — Ad Creative

Image/video + caption + CTA + destination

---

# 7) DATABASE SCHEMA (PRODUCTION-READY)

I’ll write this in a **MongoDB-style schema design**, but the same structure works in SQL too.

---

# 7.1 Advertiser Account

```ts
AdvertiserAccount {
  _id: ObjectId
  userId: ObjectId
  businessName: string
  businessEmail: string
  businessPhone?: string
  businessCategory?: string
  websiteUrl?: string
  country?: string
  verificationStatus: "pending" | "approved" | "rejected"
  verificationNotes?: string
  status: "active" | "suspended" | "under_review"
  createdAt: Date
  updatedAt: Date
}
```

---

# 7.2 Advertiser Wallet

```ts
AdvertiserWallet {
  _id: ObjectId
  advertiserId: ObjectId
  currency: "NGN"
  balance: number
  totalFunded: number
  totalSpent: number
  totalRefunded: number
  totalPromoCredits: number
  status: "active" | "suspended" | "under_review"
  createdAt: Date
  updatedAt: Date
}
```

---

# 7.3 Advertiser Wallet Transaction Ledger

This is critical. Never rely only on the wallet balance field.

```ts
AdvertiserWalletTransaction {
  _id: ObjectId
  advertiserId: ObjectId
  walletId: ObjectId
  type: "credit" | "debit"
  category:
    | "wallet_funding"
    | "campaign_spend"
    | "refund"
    | "promo_credit"
    | "manual_adjustment"
    | "failed_charge_reversal"
  amount: number
  balanceBefore: number
  balanceAfter: number
  status: "pending" | "success" | "failed"
  reference: string
  paymentProvider?: "paystack" | "flutterwave"
  campaignId?: ObjectId
  adGroupId?: ObjectId
  deliveryBatchId?: ObjectId
  metadata?: Record<string, any>
  createdAt: Date
}
```

---

# 7.4 Ad Campaign

```ts
AdCampaign {
  _id: ObjectId
  advertiserId: ObjectId
  name: string
  objective: "reach" | "traffic" | "video_views" | "engagement" | "app_installs"
  budgetType: "daily" | "lifetime"
  totalBudget: number
  dailyBudget?: number
  spentAmount: number
  startDate: Date
  endDate?: Date
  status:
    | "draft"
    | "pending_review"
    | "approved"
    | "active"
    | "paused"
    | "rejected"
    | "completed"
    | "out_of_budget"
    | "ended"
  reviewStatus: "not_submitted" | "pending" | "approved" | "rejected" | "changes_requested"
  reviewNotes?: string
  createdBy: ObjectId
  createdAt: Date
  updatedAt: Date
}
```

---

# 7.5 Ad Group / Ad Set

This is where targeting, placement, and delivery settings live.

```ts
AdGroup {
  _id: ObjectId
  campaignId: ObjectId
  advertiserId: ObjectId

  name: string

  placements: ("feed" | "reel")[]
  status: "draft" | "active" | "paused" | "archived"

  targeting: {
    countries?: string[]
    states?: string[]
    cities?: string[]
    ageMin?: number
    ageMax?: number
    genders?: ("male" | "female" | "all")[]
    interests?: string[]
    languages?: string[]
  }

  budgetType: "daily" | "lifetime"
  dailyBudget?: number
  lifetimeBudget?: number

  bidStrategy: "auto_cpm" | "auto_cpc" | "auto_cpv"
  billingEvent: "impression" | "click" | "video_view"

  pacing: "standard" | "accelerated"

  startDate: Date
  endDate?: Date

  spentAmount: number

  createdAt: Date
  updatedAt: Date
}
```

---

# 7.6 Ad Creative

```ts
AdCreative {
  _id: ObjectId
  advertiserId: ObjectId
  campaignId: ObjectId
  adGroupId: ObjectId

  creativeType: "image" | "video"
  placementType: "feed" | "reel"

  mediaUrl: string
  thumbnailUrl?: string

  caption?: string
  headline?: string
  ctaLabel?: "Shop Now" | "Learn More" | "Visit Website" | "Install App" | "Sign Up" | "Message Business"
  destinationUrl?: string
  deepLink?: string

  durationSec?: number
  aspectRatio?: "1:1" | "4:5" | "9:16" | "16:9"

  moderationStatus: "pending_review" | "approved" | "rejected" | "changes_requested"
  moderationNotes?: string

  status: "draft" | "ready" | "active" | "paused" | "archived"

  createdAt: Date
  updatedAt: Date
}
```

---

# 7.7 Ad Review Log

```ts
AdReviewLog {
  _id: ObjectId
  advertiserId: ObjectId
  campaignId?: ObjectId
  adGroupId?: ObjectId
  creativeId?: ObjectId

  reviewTargetType: "advertiser" | "campaign" | "creative"
  action: "approved" | "rejected" | "changes_requested" | "suspended"
  reasonCode?: string
  note?: string

  reviewedBy: ObjectId
  reviewedAt: Date
}
```

---

# 7.8 Ad Delivery Event (Raw)

This stores the actual delivery events used for analytics and billing.

```ts
AdDeliveryEvent {
  _id: ObjectId
  advertiserId: ObjectId
  campaignId: ObjectId
  adGroupId: ObjectId
  creativeId: ObjectId

  placement: "feed" | "reel"
  eventType: "impression" | "click" | "video_view" | "profile_visit" | "cta_click"

  viewerUserId?: ObjectId
  sessionId?: string

  costCharged: number
  currency: "NGN"

  createdAt: Date
}
```

---

# 7.9 Daily Analytics Aggregation

```ts
AdAnalyticsDaily {
  _id: ObjectId
  advertiserId: ObjectId
  campaignId: ObjectId
  adGroupId?: ObjectId
  creativeId?: ObjectId

  date: string

  impressions: number
  clicks: number
  videoViews: number
  profileVisits: number
  ctaClicks: number

  spend: number

  ctr: number
  cpm?: number
  cpc?: number
  cpv?: number

  createdAt: Date
  updatedAt: Date
}
```

---

# 7.10 Payment Record for Wallet Funding

```ts
AdvertiserPayment {
  _id: ObjectId
  advertiserId: ObjectId
  walletId: ObjectId
  provider: "paystack" | "flutterwave"
  amount: number
  currency: "NGN"
  reference: string
  status: "pending" | "success" | "failed"
  rawWebhookPayload?: any
  createdAt: Date
  updatedAt: Date
}
```

---

# 8) BACKEND API ARCHITECTURE

Below is the **full backend API structure**.

---

# 8.1 MODULES TO CREATE

```text
auth
advertiser
advertiser-wallet
campaigns
ad-groups
creatives
ad-delivery
analytics
payments
moderation
admin-ads
notifications
```

---

# 8.2 ROUTE GROUPS

---

# A) Advertiser Account APIs

## Create / upgrade to advertiser account

```http
POST /api/advertisers
```

### Body

```json
{
  "businessName": "Glow Beauty",
  "businessEmail": "ads@glowbeauty.com",
  "websiteUrl": "https://glowbeauty.com",
  "country": "Nigeria"
}
```

---

## Get advertiser profile

```http
GET /api/advertisers/me
```

---

## Update advertiser profile

```http
PATCH /api/advertisers/me
```

---

## Submit advertiser verification

```http
POST /api/advertisers/me/submit-verification
```

---

# B) Advertiser Wallet APIs

## Get wallet balance

```http
GET /api/ads/wallet
```

### Response

```json
{
  "balance": 250000,
  "currency": "NGN",
  "totalFunded": 500000,
  "totalSpent": 250000
}
```

---

## Get wallet transactions

```http
GET /api/ads/wallet/transactions?page=1&limit=20
```

---

## Initialize wallet funding

```http
POST /api/ads/wallet/fund/initiate
```

### Body

```json
{
  "amount": 100000,
  "provider": "paystack"
}
```

### Response

```json
{
  "paymentUrl": "https://...",
  "reference": "ADWALLET_12345"
}
```

---

## Verify funding status

```http
GET /api/ads/wallet/fund/verify/:reference
```

---

# C) Campaign APIs

## Create campaign

```http
POST /api/ads/campaigns
```

### Body

```json
{
  "name": "Summer Fashion Promo",
  "objective": "traffic",
  "budgetType": "lifetime",
  "totalBudget": 150000,
  "startDate": "2026-07-01T00:00:00Z",
  "endDate": "2026-07-10T23:59:59Z"
}
```

---

## Get campaigns

```http
GET /api/ads/campaigns
```

Filters:

* status
* objective
* date range

---

## Get single campaign

```http
GET /api/ads/campaigns/:campaignId
```

---

## Update campaign

```http
PATCH /api/ads/campaigns/:campaignId
```

---

## Pause campaign

```http
POST /api/ads/campaigns/:campaignId/pause
```

---

## Resume campaign

```http
POST /api/ads/campaigns/:campaignId/resume
```

---

## Submit campaign for review

```http
POST /api/ads/campaigns/:campaignId/submit-review
```

---

# D) Ad Group APIs

## Create ad group

```http
POST /api/ads/campaigns/:campaignId/ad-groups
```

### Body

```json
{
  "name": "Lagos Fashion Audience",
  "placements": ["feed", "reel"],
  "targeting": {
    "countries": ["Nigeria"],
    "states": ["Lagos"],
    "ageMin": 18,
    "ageMax": 34,
    "interests": ["fashion", "beauty"]
  },
  "budgetType": "daily",
  "dailyBudget": 20000,
  "bidStrategy": "auto_cpm",
  "billingEvent": "impression"
}
```

---

## List ad groups in campaign

```http
GET /api/ads/campaigns/:campaignId/ad-groups
```

---

## Update ad group

```http
PATCH /api/ads/ad-groups/:adGroupId
```

---

## Pause ad group

```http
POST /api/ads/ad-groups/:adGroupId/pause
```

---

# E) Creative APIs

## Create creative

```http
POST /api/ads/ad-groups/:adGroupId/creatives
```

Use multipart/form-data for media upload.

Fields:

* creativeType
* placementType
* caption
* headline
* ctaLabel
* destinationUrl
* media file

---

## List creatives

```http
GET /api/ads/ad-groups/:adGroupId/creatives
```

---

## Get creative

```http
GET /api/ads/creatives/:creativeId
```

---

## Update creative

```http
PATCH /api/ads/creatives/:creativeId
```

---

## Submit creative for review

```http
POST /api/ads/creatives/:creativeId/submit-review
```

---

## Archive creative

```http
POST /api/ads/creatives/:creativeId/archive
```

---

# F) Analytics APIs

## Campaign analytics summary

```http
GET /api/ads/campaigns/:campaignId/analytics?range=7d
```

### Response

```json
{
  "impressions": 240000,
  "clicks": 5200,
  "videoViews": 31000,
  "spend": 73000,
  "ctr": 2.17,
  "cpm": 304.16
}
```

---

## Ad group analytics

```http
GET /api/ads/ad-groups/:adGroupId/analytics?range=7d
```

---

## Creative analytics

```http
GET /api/ads/creatives/:creativeId/analytics?range=7d
```

---

## Wallet spend analytics

```http
GET /api/ads/wallet/spend-summary?range=30d
```

---

# G) Delivery / Tracking APIs

Most delivery tracking should happen server-side, but these endpoints can exist for internal/event ingestion.

## Register click

```http
POST /api/ads/events/click
```

## Register impression

```http
POST /api/ads/events/impression
```

## Register video view

```http
POST /api/ads/events/video-view
```

---

# H) Admin Moderation APIs

## Get pending advertisers

```http
GET /api/admin/ads/advertisers/pending
```

## Approve advertiser

```http
POST /api/admin/ads/advertisers/:advertiserId/approve
```

## Reject advertiser

```http
POST /api/admin/ads/advertisers/:advertiserId/reject
```

Body:

```json
{
  "reason": "Business verification incomplete"
}
```

---

## Get pending campaigns

```http
GET /api/admin/ads/campaigns/pending
```

---

## Approve campaign

```http
POST /api/admin/ads/campaigns/:campaignId/approve
```

---

## Reject campaign

```http
POST /api/admin/ads/campaigns/:campaignId/reject
```

---

## Get pending creatives

```http
GET /api/admin/ads/creatives/pending
```

---

## Approve creative

```http
POST /api/admin/ads/creatives/:creativeId/approve
```

---

## Reject creative

```http
POST /api/admin/ads/creatives/:creativeId/reject
```

---

## Request creative changes

```http
POST /api/admin/ads/creatives/:creativeId/request-changes
```

---

## Suspend advertiser

```http
POST /api/admin/ads/advertisers/:advertiserId/suspend
```

---

# 9) DELIVERY ENGINE ARCHITECTURE

This is the part that actually **serves ads into feed/reels** and deducts spend.

---

# 9.1 High-level flow

```text
Advertiser funds wallet
    ↓
Campaign + ad group + creative created
    ↓
Campaign submitted for review
    ↓
Admin approves advertiser + campaign + creative
    ↓
Delivery engine selects eligible ads
    ↓
Ad appears in Feed or Reels
    ↓
Impression / click / video view event logged
    ↓
Wallet spend deducted
    ↓
Analytics updated
```

---

# 9.2 Delivery engine components

Build these backend services:

### 1. Eligibility Service

Checks:

* advertiser active?
* wallet active?
* wallet has balance?
* campaign active?
* campaign within date range?
* creative approved?
* placement matches feed/reel request?

### 2. Targeting Match Service

Checks whether a viewer matches targeting:

* country/state
* age
* interests
* language

### 3. Ranking / Selection Service

Among eligible ads, choose which one to serve based on:

* campaign budget remaining
* ad group budget remaining
* placement compatibility
* pacing rules
* recent delivery frequency
* CTR / performance weighting (later)
* fairness rotation (to avoid one campaign dominating)

### 4. Billing Service

Calculates cost when impression/click/view occurs and debits advertiser wallet.

### 5. Analytics Aggregator

Consumes raw delivery events and updates daily stats.

---

# 10) FEED AD DELIVERY FLOW

When user opens feed:

```text
Feed API requests content batch
↓
Feed service fetches organic posts
↓
Ads engine asks for eligible feed ads for this viewer
↓
One ad inserted every N posts (example every 6–10 posts)
↓
Sponsored post returned in feed response
```

## Recommended MVP frequency

* show 1 feed ad after every **6–10 organic posts**
* avoid showing same advertiser too frequently in a short session

---

# 11) REEL AD DELIVERY FLOW

When user swipes reels:

```text
Reels service loads next reel batch
↓
Ads engine checks if this position should be ad slot
↓
If yes, fetch eligible reel ad
↓
Return ad in reel stream with "sponsored" tag
```

## Recommended MVP frequency

* 1 ad after every **4–8 reels**
* don’t show ads too early in a new session
* avoid showing same ad repeatedly to same user within a short window

---

# 12) BILLING MODEL RECOMMENDATION

## MVP

Use **CPM** for both feed and reels first.

### Why CPM first

* simpler to bill
* easier to predict spend
* easier to implement pacing
* avoids click-fraud complexity early on

### Example CPM rule

```text
Feed Ad CPM = ₦800
Reel Ad CPM = ₦1,200
```

Meaning:

* 1,000 feed impressions = ₦800 spend
* 1,000 reel impressions = ₦1,200 spend

You can later add:

* CPC for traffic campaigns
* CPV for reel/video campaigns
* CPA for conversion campaigns

---

# 13) WALLET SPEND DEDUCTION MODEL

## Recommended approach

Do **micro-batched debits**, not one DB write per impression.

### Bad approach

Every impression → debit wallet immediately
This will become expensive and noisy at scale.

### Better approach

1. Log raw delivery events
2. Aggregate spend in short windows (e.g. every 10–30 seconds per campaign/ad group)
3. Debit wallet in batched spend transactions

Example:

```text
Ad served 1,000 times in last 30 seconds
↓
Spend = ₦800
↓
One wallet debit transaction created
```

This is much more scalable.

---

# 14) ADMIN MODERATION FLOW

This is a critical part of your ads platform.

---

# 14.1 What should be reviewed

## A) Advertiser account review

Check:

* business legitimacy
* suspicious account behavior
* missing verification info
* policy risk

## B) Campaign review

Check:

* campaign objective and destination make sense
* no misleading promotion
* no suspicious targeting or abusive intent

## C) Creative review

Check:

* media quality
* prohibited claims
* inappropriate or misleading content
* broken destination links
* placement compatibility (e.g. reel creative should be vertical)

---

# 14.2 Moderation statuses

For advertisers:

* pending
* approved
* rejected
* suspended

For campaigns:

* draft
* pending_review
* approved
* rejected
* changes_requested

For creatives:

* pending_review
* approved
* rejected
* changes_requested

---

# 14.3 Moderation workflow

## Step 1 — advertiser submits campaign

System checks:

* wallet exists
* campaign has ad group
* ad group has creative
* creative uploaded successfully

## Step 2 — create moderation tasks

Create review queue items for:

* campaign
* creative(s)

## Step 3 — admin reviews

Admin can:

* approve
* reject
* request changes

## Step 4 — campaign activation

Campaign only activates if:

* advertiser approved
* campaign approved
* at least one creative approved

---

# 14.4 Admin moderation dashboard sections

Build these tabs:

## Advertisers

* pending advertiser accounts
* approved advertisers
* suspended advertisers
* advertiser detail page

## Campaigns

* pending campaigns
* active campaigns
* paused campaigns
* rejected campaigns

## Creatives

* pending creatives
* rejected creatives
* approved creatives
* flagged creatives

## Wallets

* top spenders
* failed payments
* refunds/credits
* suspicious wallet activity

## Delivery Monitoring

* impression volume
* spend anomalies
* campaigns draining too fast
* ads with very high impressions but zero clicks

---

# 15) ADMIN ACTIONS

Admin should be able to:

* approve advertiser
* reject advertiser with reason
* approve campaign
* reject campaign with reason
* approve creative
* reject creative with reason
* request creative changes
* pause campaign
* suspend advertiser
* issue wallet refund
* issue promo credit
* block a destination domain if needed

---

# 16) REACT NATIVE ADVERTISER DASHBOARD STRUCTURE

Now let’s design the **mobile advertiser side** in your SocialSky React Native app.

---

# 16.1 Navigation structure

```text
AdvertiserDashboard
├── OverviewScreen
├── WalletScreen
├── FundWalletScreen
├── CampaignsScreen
├── CreateCampaignScreen
├── CampaignDetailsScreen
├── AdGroupsScreen
├── CreateAdGroupScreen
├── CreativesScreen
├── CreateCreativeScreen
├── AnalyticsScreen
├── BillingHistoryScreen
├── AdvertiserProfileScreen
└── NotificationsScreen
```

---

# 16.2 Recommended bottom tabs for advertiser mode

```text
Home / Overview
Campaigns
Wallet
Analytics
Profile
```

---

# 16.3 Screen-by-screen structure

---

# A) Overview Screen

## Purpose

Quick business summary

## Show:

* wallet balance
* active campaigns count
* spend today
* spend last 7 days
* impressions today
* clicks today
* top performing campaign
* pending reviews / rejected creatives alerts

## Actions:

* Fund wallet
* Create campaign
* View analytics
* Fix rejected creative

---

# B) Wallet Screen

## Show:

* current wallet balance
* total funded
* total spent
* promo credits
* transaction list

## Actions:

* Fund wallet
* View payment history
* Filter transactions
* Download invoice later (phase 2)

---

# C) Fund Wallet Screen

## Show:

* amount input
* quick amount chips (₦10k, ₦50k, ₦100k, ₦250k)
* payment provider selection
* fee notice if needed

## Flow:

1. user enters amount
2. app calls `/api/ads/wallet/fund/initiate`
3. redirect to payment
4. verify payment
5. show success state
6. wallet refreshes

---

# D) Campaigns Screen

## Show:

* all campaigns
* campaign status chips
* spend, impressions, clicks summary per campaign
* filters: active / paused / pending / rejected

## Actions:

* create campaign
* pause/resume
* open campaign details
* duplicate campaign later

---

# E) Create Campaign Screen

## Step 1 — Campaign basics

* campaign name
* objective
* budget type
* total budget / daily budget
* schedule

## Step 2 — Ad Group

* placement: feed / reel
* targeting
* billing event
* ad group budget

## Step 3 — Creative

* upload media
* caption/headline
* CTA
* destination URL

## Step 4 — Review & submit

* summary screen
* estimated spend note
* submit for review button

---

# F) Campaign Details Screen

## Show:

* campaign status
* approval status
* budget and spend
* ad groups list
* creatives list
* analytics cards
* review notes if rejected

## Actions:

* pause/resume
* edit campaign
* edit targeting
* add new creative
* submit changes for review

---

# G) Creatives Screen

## Show:

* creative thumbnails/videos
* approval status
* placement type
* CTA label
* rejection reason if any

## Actions:

* upload creative
* replace creative
* resubmit rejected creative

---

# H) Analytics Screen

## Filters

* today
* 7 days
* 30 days
* custom later

## Show:

* impressions
* clicks
* video views
* CTR
* spend
* top campaign
* spend by placement
* campaign performance chart

---

# I) Advertiser Profile Screen

## Show:

* business info
* verification status
* website
* business email
* policy alerts

## Actions:

* update profile
* resubmit verification
* contact support later

---

# 17) REACT NATIVE COMPONENTS YOU SHOULD BUILD

Create reusable components for the ads system:

### Cards

* `WalletBalanceCard`
* `CampaignSummaryCard`
* `AnalyticsMetricCard`
* `ReviewStatusBanner`

### Lists / Rows

* `CampaignListItem`
* `WalletTransactionItem`
* `CreativeListItem`

### Forms

* `BudgetInput`
* `PlacementSelector`
* `TargetingSelector`
* `ObjectivePicker`
* `CTASelector`
* `MediaUploader`

### Charts

* `SpendChart`
* `ImpressionChart`
* `CTRChart`

---

# 18) BACKEND FOLDER STRUCTURE RECOMMENDATION

For your Node/Express backend, structure ads like this:

```text
src/
  modules/
    ads/
      advertiser/
        advertiser.model.js
        advertiser.service.js
        advertiser.controller.js
        advertiser.routes.js

      wallet/
        advertiserWallet.model.js
        advertiserWalletTransaction.model.js
        wallet.service.js
        wallet.controller.js
        wallet.routes.js

      campaigns/
        campaign.model.js
        adGroup.model.js
        creative.model.js
        campaign.service.js
        campaign.controller.js
        campaign.routes.js

      analytics/
        adDeliveryEvent.model.js
        adAnalyticsDaily.model.js
        analytics.service.js
        analytics.controller.js

      moderation/
        reviewLog.model.js
        moderation.service.js
        moderation.controller.js

      delivery/
        eligibility.service.js
        targeting.service.js
        adSelection.service.js
        billing.service.js
        delivery.controller.js

      payments/
        advertiserPayment.model.js
        adsPaymentWebhook.controller.js
        adsPayment.service.js
```

---

# 19) RECOMMENDED BACKGROUND JOBS / QUEUES

You’ll need queues for scalability.

## Queues to create

* `ads-wallet-funding-queue`
* `ads-spend-billing-queue`
* `ads-analytics-aggregation-queue`
* `ads-review-notification-queue`
* `ads-campaign-state-queue`

## Jobs

### 1. Wallet funding processor

Handles verified funding credits

### 2. Spend billing processor

Aggregates ad spend and debits wallets

### 3. Analytics rollup job

Aggregates raw events into daily analytics

### 4. Campaign budget guard job

Pauses campaigns that hit budget / low balance

### 5. Review notification job

Sends push/email when campaign is approved/rejected

---

# 20) ANALYTICS YOU SHOULD TRACK FROM DAY 1

For each campaign/ad group/creative:

* impressions
* clicks
* CTR
* spend
* video views
* average watch duration (for reels later)
* CTA clicks
* profile visits
* remaining budget
* daily spend trend

---

# 21) IMPORTANT DELIVERY / PRODUCT RULES

## Rule 1 — Campaign cannot spend above wallet balance

Hard stop.

## Rule 2 — Campaign cannot spend above campaign budget

Once budget is exhausted, pause it.

## Rule 3 — Ad group cannot spend above ad group budget

If ad group budget is hit, stop that ad group only.

## Rule 4 — Creative must match placement

* reel creative should be 9:16 video
* feed creative can be image or video

## Rule 5 — Ads must be labeled sponsored

Always show “Sponsored” / “Ad”.

---

# 22) RECOMMENDED MVP ROLLOUT PLAN

---

# PHASE 1 — FOUNDATION

Build:

* advertiser account
* advertiser wallet
* wallet funding
* wallet transaction history
* campaign CRUD
* ad group CRUD
* creative upload
* admin review flow
* feed ads delivery
* basic analytics

---

# PHASE 2 — REELS ADS

Add:

* reel ads delivery
* reel video analytics
* better pacing rules
* creative validation for 9:16
* watch-time metrics

---

# PHASE 3 — OPTIMIZATION

Add:

* CPC / CPV billing
* smarter ranking
* frequency caps
* campaign duplication
* promo credits
* advertiser notifications
* budget recommendations

---

# PHASE 4 — ADVANCED ADS MANAGER

Add:

* A/B creative testing
* pixel / conversion tracking
* lookalike audiences
* retargeting
* boosted organic posts
* creator partnership ads / spark-style ads
* automated bidding

---

# 23) WHAT I RECOMMEND YOU BUILD FIRST

If you want the cleanest launch path for SocialSky, do it in this order:

## Step 1

**Advertiser Wallet + Funding + Ledger**

## Step 2

**Campaign + Ad Group + Creative data model**

## Step 3

**Admin moderation flow**

## Step 4

**Feed ad insertion + impression billing**

## Step 5

**Advertiser dashboard analytics**

## Step 6

**Reel ads delivery**

That sequence keeps the system stable and lets you monetize before adding more complexity.

---

# 24) MY RECOMMENDED SOCIALSKY MVP ADS PRICING MODEL

For launch:

## Feed Ads

* billing: CPM
* placement: sponsored feed posts
* creative: image or video
* objective: reach / traffic

## Reel Ads

* billing: CPM initially
* placement: sponsored reel between organic reels
* creative: vertical video
* objective: video_views / traffic

This is much simpler than trying to launch with full CPC/CPA optimization on day one.

---

# 25) WHAT THIS GIVES SOCIALSKY

If you build the system above, SocialSky gets:

* a real **self-serve advertiser wallet**
* proper **campaign architecture**
* **feed ads + reel ads** monetization
* **moderation control**
* **scalable analytics**
* **clean mobile advertiser dashboard**
* a foundation you can later expand into:

  * boosted posts
  * creator sponsorship marketplace
  * creator partnership ads
  * conversion tracking
  * retargeting
  * business center / agency accounts

---

If you want, the next best step is for me to turn this into **implementation-ready engineering deliverables**. I can do **either one or both** of these next:

## Option 1 — Backend build package

I’ll generate:

* **full Express.js folder structure**
* **MongoDB models**
* **controllers + services + routes**
* **wallet funding webhook flow**
* **campaign CRUD endpoints**
* **admin moderation endpoints**

## Option 2 — React Native build package

I’ll generate:

* **full advertiser dashboard screen code structure**
* **Zustand stores**
* **API service files**
* **Create Campaign multi-step UI**
* **Wallet + analytics + campaign screens**

If you want speed, say:

**“Start with Option 1”**
or
**“Build both Option 1 and Option 2.”**

[1]: https://tikadtools.com/blog/tiktok-ads-manager/?utm_source=chatgpt.com "TikTok Ads Manager: The 2026 Complete Practical Guide - TikAdTools"
