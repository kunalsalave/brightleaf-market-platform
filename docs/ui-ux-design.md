# Brightleaf Market UI/UX Design

## Scope and status

This document describes the frontend implemented in `apps/web`, limited to the five mandatory modules. Dashboard, Connector, Reconciliation, Price Management, and Supplier Invoice Processing load business records from their backend APIs. API failures show unavailable/error states rather than substitute business data. Ask Your Business Data has no backend API and is visibly unavailable instead of returning hardcoded answers. No original assignment source file is changed by invoice upload or connector processing.

The existing repository did not contain Ant Design or another UI component library. To avoid adding an unnecessary dependency, this UI uses React, TypeScript and accessible custom CSS components. The planned Ant Design choice remains unimplemented.

## Design principles

- **Simple language:** page headings and actions use everyday English, with short explanations directly below each heading.
- **Easy scanning:** the Dashboard uses a few totals, a store list and a short attention list instead of decorative charts and repeated summary cards.
- **English throughout:** all user-facing text in the five modules, shared interface, and Guided Tour uses simple, professional English.
- **Calm presentation:** neutral page background, clear text and restrained colors. Status colors are always paired with words.
- **Clear data sources:** API-backed modules are labeled as database/API data. Business Q&A and notifications that lack APIs are labeled unavailable and do not show invented records.
- **Helpful guidance:** first-time users see an interactive guided tour with clear English explanations. The header has a Take a Tour control for replay.
- **Accessible interaction:** semantic headings, labels, keyboard-operable navigation and tables, visible focus styles, and reduced-motion support.
- **Responsive behavior:** navigation becomes a drawer on small screens and tables scroll inside their own containers.

## Color palette

| Use | Color | Example |
| --- | --- | --- |
| Sidebar / primary ink | Deep navy `#15233B` | Main navigation, app identity |
| Primary action | Blue `#4263DF` | Main buttons, active elements, selected navigation and actions |
| Page canvas | Neutral `#F4F6FA` | Application background |
| Surface | White `#FFFFFF` | Cards, tables, dialogs |
| Main text | Slate `#182230` | Headings and high-priority values |
| Secondary text | Muted slate `#6F7B8D` | Descriptions and labels |
| Success | Green `#18805E` | Processed/reviewed states |
| Attention | Amber `#A9650C` | Coverage and review warnings |
| Error | Red `#C34848` | Rejections and amount mismatches |

Status color is paired with a text label; color alone does not encode state.

## Typography and spacing

The UI uses a system sans-serif stack, with slightly stronger display weight on page titles and metric values. Small uppercase eyebrow labels are used for section context; body copy stays compact but readable. Spacing follows a consistent 4/8-pixel rhythm. Cards use 9–10px radii, one-pixel borders and low-contrast shadows.

## Layout and navigation

The desktop shell has a left sidebar, sticky top header and centered main content area. The header shows the active page title once, alongside a global store selector (All stores, BL01 Riverside, BL02 Old Town), a business date input, an unconnected notification control and the Take a Tour action. Page descriptions and actions remain in the content, without repeating the title. Store Data is the header title for the Connector route. The sidebar contains **only** Dashboard, Connector, Reconciliation, Price Management and AI Features.

Navigation uses lightweight hash routes so no router package is required:

| Screen | Route |
| --- | --- |
| Dashboard | `#/dashboard` |
| Connector | `#/connector` |
| Reconciliation | `#/reconciliation` |
| Price Management | `#/price-management` |
| AI Features | `#/ai-features` |

Each screen has a concise description. The shared banner identifies API-backed pages and calls out unavailable AI Q&A rather than labeling live records as illustrative.

## Screen descriptions

### Dashboard

Uses the heading “Dashboard” with the introduction “View your store’s daily business in one place.” The existing store and business-date selectors remain in the shared header.

The page has four plain summary cards: Total Sales, Total Transactions, Cash Collected and Data Import Status. Their values come from `GET /api/dashboard` for the selected store and business date. Request failures show an error and retry action rather than sample totals. Dashboard values may include review-required calculations or store-reported amounts where transaction files are missing; the UI identifies those figures as not transaction-verified.

Store performance always compares BL01 Riverside and BL02 Old Town side by side, with net sales, transaction count and data availability. Needs Your Attention lists only issues supported by the existing analysis: missing BL02 transaction files, the BL01 Oct 4 $10.00 EOD grand-total mismatch, and the BL01 Oct 14 EOD file awaiting transaction-coverage review. Each item identifies the store, explains what happened and gives a next step that links to Connector or Reconciliation. There is no sales trend chart because the existing demo trend is not backed by an identified source series.

The summary cards use four columns on wide desktop layouts, two columns on tablet layouts and one column on mobile. Explanations and actions wrap for narrow screens. Statuses use text so they remain understandable without color.

### Connector

The page is titled “Store Data” and explains in simple English that store hubs send sales, shift and daily summary files for checking. It uses the existing global Store menu to filter All Stores, BL01 Riverside or BL02 Old Town; the shared business date selector remains in the application header. The table has a separate received-date filter because the example records expose receipt timestamps, not a consistent business-date field. The page labels this distinction to avoid implying receipt time is the business date.

Four summary cards (Total Files, Successfully Read, Needs Review and Rejected Files) are calculated from recorded store-hub file metadata for the selected store and received date. Supplier invoice uploads and master-data artifacts are not shown in this store-file list. The page labels those records as live and reports API unavailability without falling back to demo rows. Until a successful response, summary values show “Not available”; a successful empty result is shown as zero. The searchable file table shows file name, store, file type, received date and time, records, status and action. Record counts are clearly marked unavailable because the foundation schema does not store them. Clicking a row or Details opens the centered File Details modal with the stored file result and metadata.

The page defines all four statuses in simple English, shows the three-step store file flow, and warns operators to leave source OUTBOX files unchanged because other store programs also use them. Connector processing is file-level only; individual transaction records are not stored. Summary cards and process steps stack responsively, and the file table scrolls within its own panel on narrow screens.

### Reconciliation

The page explains that it compares calculated sales from available transaction records with the store's hub-reported end-of-day totals. Its filters use the shared store and business-date selections, plus a Reconciliation Status filter for All, Matched, Needs Review or Missing Data. Rows, summaries and details come from the reconciliation API; unavailable source values stay unavailable rather than being replaced with examples.

Four summary cards show calculated net sales, hub-reported net sales, sales difference and cash difference. Values are displayed per store; the interface does not add figures across stores. A missing TLOG is displayed as Not Available, never as zero. The UI does not show a final difference for an incomplete feed and states that missing records do not prove a sales mismatch.

The sales table shows store, business date, calculated and reported net sales, the net-sales difference, tax, gift-card loads, grand total, status and View Details. Tax, gift-card loads and grand totals show hub and transaction-record values separately. The difference convention is calculated net sales minus hub-reported net sales. Values and statuses are returned by the API; status labels distinguish matched rows, review findings and missing source data.

The Cash Reconciliation section displays the selected store and date's saved cash inputs and calculated difference from the API. A separate cash-refund amount remains Not Available when the source summary does not provide it. Cancelled drops are not included in expected cash. Review status and missing inputs remain visible.

Issues Requiring Attention lists only documented findings: missing TLOG coverage, the Oct 4 $10.00 EOD grand-total discrepancy, the Oct 6 $6.49 net/grand discrepancy, repeated sequence IDs (the supplied repeated payloads were identical on reinspection), and the unknown R9 device reference. Each issue states what happened, why it matters, a review step and source references. The missing-coverage item links to Store Data; other guidance does not claim to process or correct source files.

Selecting a row or View Details opens a centered Reconciliation Details modal with reported and calculated values, the available cash breakdown, related warnings and source references. The shared modal closes with its Close button, Escape or a backdrop click, restores focus and locks background scrolling. The comparison table scrolls within its panel on small screens; summary cards and cash details adapt to narrow layouts.

### Price Management

Catalog items, price changes, totals, and ACK/REJ outcomes load from the Price Management API. Search and filters operate on those returned records. Applied and rejected outcomes retain the ACK/REJ reference and rejection reason when available; a PARTIAL result is not shown as a full success.

The price-change form loads the selected store's catalog from the API and accepts only a proposed price. It has no reason field because the available exchange specification does not define one. A review step precedes saving a Draft through the API. Submission uses the implemented workflow; an applied result requires supporting hub acknowledgement evidence. Details open in the shared centered modal.

### AI Features

The Supplier Invoice Processing view loads actual uploaded invoice records from the API. Extraction attempts use the configured Gemini provider, and candidate values, confidence, provenance, financial checks, human review, and verification status are saved and returned by the API. Missing fields remain empty, failed extraction remains visibly failed, and no invoice is marked verified automatically.

The invoice file area uploads supported PDF and image files to the backend's runtime storage. It does not modify original assignment files under `data/source/`. Review and verification actions use API endpoints and are persisted; verification remains blocked when required checks are incomplete.

Invoice records, extraction attempts, review values, and verification results are loaded from the local API. Ask Your Business Data does not have a backend API yet; the former fixed sample answers have been removed and the input is disabled until live API support exists.

## Reusable component structure

| Component/module | Responsibility |
| --- | --- |
| `layouts/AppLayout.tsx` | Responsive shell, sidebar, header, global selectors and page-specific API source notice |
| `app/routes.ts` | The five allowed navigation routes and their labels/icons |
| `components/Icon.tsx` | Small inline SVG icon set; no icon package dependency |
| `components/PageHeader.tsx` | Shared title, context and page actions |
| `components/StatusBadge.tsx` | Accessible text status with color treatment |
| `components/Modal.tsx` | Shared responsive dialog with Escape/backdrop close, focus handling and background scroll lock |
| `components/DataTable.tsx` | Keyboard-focusable, horizontally scrollable table and empty message |
| `components/FilterBar.tsx` | Shared search/filter/action arrangement |
| `components/EmptyState.tsx` | No-selection/no-results presentation |
| `features/*` | Screen-level composition and API-backed data state |
| `styles.css` | Shared design tokens, component styles and responsive breakpoints |

API-backed pages show loading, unavailable, and retry states rather than substituting illustrative business records when a request fails.

## Responsive behavior

- **Desktop:** full navigation, simple business totals, readable store/file tables and clear page actions.
- **Tablet:** compact navigation and tables that scroll within their own panels.
- **Mobile:** navigation opens as a drawer, the active page title stays visible on its own header row above compact controls, summary content stacks, and tables scroll within their own panels. Detail dialogs use nearly the full screen on mobile and scroll internally. The tour opens the drawer when explaining module navigation.
- **Narrow screens:** the date input hides at very narrow widths so the store selector and help control remain usable.

The layout supports reduced motion and visible keyboard focus. Browser checks exercised the tour at desktop, tablet and mobile widths and found no page-level horizontal overflow. The headless browser used for those checks reports CSS viewport widths of about 1418px, 746px and 499px respectively.

## Guided first-time tour

The reusable tour is configured in `apps/web/src/app/guidedTourSteps.ts` and displayed by `components/GuidedTour.tsx`. It has nine steps: Welcome, store selector, business date, Dashboard, Connector, Reconciliation, Price Management, AI Features, and completion. Every title and explanation uses simple English and explains the section’s purpose, value, and basic use.

Targeted steps dim the rest of the page, outline the control being explained and place a readable tooltip nearby. The Dashboard step highlights both its navigation link and its summary area. Connector and Price Management tour steps describe saved records and the configured working inbox rather than demo examples. The AI step explains that invoice extraction depends on Gemini and that business Q&A is unavailable. The tour scrolls targets into view and opens the mobile navigation drawer for module steps. The welcome and completion steps use a centered dialog. Clicking outside does not dismiss the tour. Tour controls are Next, Previous, Skip Tour, Finish Tour, Start Using Application, and Take a Tour. Finish Tour closes the tour on the current page; Start Using Application closes it and opens the Dashboard.

On first visit, the app checks the `brightleaf-guided-tour-v1` localStorage key. If no value exists, it starts the tour. Skipping saves `skipped`; completing saves `completed`, so it will not start automatically again. The header's Take a Tour button replays it at any time. If browser storage is unavailable, the tour still works for the current visit.

## Data source status

Dashboard, Connector, Reconciliation, Price Management, and Supplier Invoice Processing request business records from their backend APIs. The API and shared layout do not replace failed requests with hardcoded business values. Dashboard totals can include review-required calculations and store-reported totals when transaction files are missing; they are explicitly not transaction-verified. Reconciliation comparisons remain unavailable where compatible source values are missing. Price changes are only marked applied when hub acknowledgement evidence supports that status. Invoice extraction is not verified until a person completes the documented review flow.

Ask Your Business Data is not connected to a backend API, so it does not provide answers and its prompt controls are disabled. No fixed example answers are shown. Filters and modal selection are local presentation state; they do not create business records.

## Visual refinement

The shared interface uses a clearer type scale and stronger spacing hierarchy across all five modules. Page titles, descriptions, table content, form controls, status labels, and invoice review text are sized for comfortable reading. Cards and panels have consistent padding, borders, corner radii, and restrained shadows. Loading uses an accessible status message, compact spinner, and table skeleton rows instead of blank or misleading content. Animations respect reduced-motion preferences. The mobile overrides preserve the compact header and stacked layouts while keeping controls and labels legible. This refinement uses the existing CSS design system and does not change module behavior or add a styling dependency.
# Phase 15 Price Management integration

The Price Management screen now reads catalog and change records from the API. It shows database-backed status totals, store/status filters, loading and retry states, an exchange-field-only draft review, and hub response details. Money is formatted from decimal strings and integer cents; frontend code does not use floating-point arithmetic for price differences. Draft submission is explicit, and the page labels the change `Submitted` while waiting for hub evidence. Only a valid ACK can display an applied status. The page does not show static price demo data or claim a successful hub application without a response.
