# Brightleaf Market UI/UX Design

## Scope and status

This document describes the frontend implemented in `apps/web`, limited to the five mandatory modules. The Store Data / Connector page now reads recorded file-level results from the connector API. It shows an explicit unavailable or empty state when the API has no records and does not substitute the former illustrative Connector rows. Other modules continue to use their existing illustrative data. No original store file is changed by Connector processing.

The existing repository did not contain Ant Design or another UI component library. To avoid adding an unnecessary dependency, this UI uses React, TypeScript and accessible custom CSS components. The planned Ant Design choice remains unimplemented.

## Design principles

- **Simple language:** page headings and actions use everyday English, with short explanations directly below each heading.
- **Easy scanning:** the Dashboard uses a few totals, a store list and a short attention list instead of decorative charts and repeated summary cards.
- **English throughout:** all user-facing text in the five modules, shared interface, and Guided Tour uses simple, professional English.
- **Calm presentation:** neutral page background, clear text and restrained colors. Status colors are always paired with words.
- **Clear preview boundaries:** illustrative data remains labeled in preview modules; the Connector identifies live file records and shows an unavailable state when its API cannot be reached.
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

The desktop shell has a left sidebar, sticky top header and centered main content area. The header shows the active page title once, alongside a global store selector (All stores, BL01 Riverside, BL02 Old Town), a business date input, preview notification control and generic Operations profile display. Page descriptions and actions remain in the content, without repeating the title. Store Data is the header title for the Connector route. The sidebar contains **only** Dashboard, Connector, Reconciliation, Price Management and AI Features.

Navigation uses lightweight hash routes so no router package is required:

| Screen | Route |
| --- | --- |
| Dashboard | `#/dashboard` |
| Connector | `#/connector` |
| Reconciliation | `#/reconciliation` |
| Price Management | `#/price-management` |
| AI Features | `#/ai-features` |

Each screen has a concise description. The persistent preview banner applies to illustrative modules; Connector status is fetched from the API when available.

## Screen descriptions

### Dashboard

Uses the heading “Dashboard” with the introduction “View your store’s daily business in one place.” The existing store and business-date selectors remain in the shared header.

The page has four plain summary cards: Total Sales, Total Transactions, Cash Collected and Data Import Status. Each card explains its meaning in simple English. Total Sales and Total Transactions use the existing illustrative store figures and respond to the store selector. Since the current dashboard examples do not provide a combined cash total for the selected business date, Cash Collected says “Not available” instead of implying a value. A visible DEMO DATA label and note explain that figures are illustrative and coverage is incomplete.

Store performance always compares BL01 Riverside and BL02 Old Town side by side, with net sales, transaction count and data availability. Needs Your Attention lists only issues supported by the existing analysis: missing BL02 transaction files, the BL01 Oct 4 $10.00 EOD grand-total mismatch, and the BL01 Oct 14 EOD file awaiting transaction-coverage review. Each item identifies the store, explains what happened and gives a next step that links to Connector or Reconciliation. There is no sales trend chart because the existing demo trend is not backed by an identified source series.

The summary cards use four columns on wide desktop layouts, two columns on tablet layouts and one column on mobile. Explanations and actions wrap for narrow screens. Statuses use text so they remain understandable without color.

### Connector

The page is titled “Store Data” and explains in simple English that store hubs send sales, shift and daily summary files for checking. It uses the existing global Store menu to filter All Stores, BL01 Riverside or BL02 Old Town; the shared business date selector remains in the application header. The table has a separate received-date filter because the example records expose receipt timestamps, not a consistent business-date field. The page labels this distinction to avoid implying receipt time is the business date.

Four summary cards (Total Files, Successfully Read, Needs Review and Rejected Files) are calculated from recorded file metadata for the selected store and received date. The page labels those records as live and reports API unavailability without falling back to demo rows. The searchable file table shows file name, store, file type, received date and time, records, status and action. Record counts are clearly marked unavailable because the foundation schema does not store them. Clicking a row or Details opens the centered File Details modal with the stored file result and metadata.

The page defines all four statuses in simple English, shows the three-step store file flow, and warns operators to leave source OUTBOX files unchanged because other store programs also use them. Connector processing is file-level only; individual transaction records are not stored. Summary cards and process steps stack responsively, and the file table scrolls within its own panel on narrow screens.

### Reconciliation

The page explains that it compares calculated sales from available transaction records with the store's hub-reported end-of-day totals. Its filters use the shared store and business-date selections, plus a Reconciliation Status filter for All, Matched, Needs Review or Missing Data. A DEMO DATA label appears with the comparison summary.

Four summary cards show calculated net sales, hub-reported net sales, sales difference and cash difference. Values are displayed per store; the interface does not add figures across stores. The examples are limited to documented comparisons for BL01 on Oct 4, 5, 6, 8 and 9, and the Oct 14 EOD summaries for both stores. A missing TLOG is displayed as Not Available, never as zero. For Oct 9, the EOD reports 205 transactions while only 119 distinct transaction records are available. The UI does not show a final difference for this incomplete feed and states that missing records do not prove a sales mismatch.

The sales table shows store, business date, calculated and reported net sales, the net-sales difference, tax, gift-card loads, grand total, status and View Details. Tax, gift-card loads and grand totals show hub and transaction-record values separately. The difference convention is calculated net sales minus hub-reported net sales. Existing amounts are pre-reviewed illustrative values; the screen adds no financial calculations. Readable status labels distinguish matched rows, review findings and missing source data.

The Cash Reconciliation section shows the documented BL01 Oct 5, Shift 1 example: $300.00 opening float, $359.42 net cash tenders, $300.00 completed cash drops, $359.42 expected cash, $359.42 counted cash and a $0.00 difference. The shift summary does not provide a separate cash-refund amount, so the UI marks that component Not Available separately and explains that refunds reduce net cash tenders. Cancelled drops are not included in the expected-cash formula. This remains an illustrative display and does not run a live reconciliation.

Issues Requiring Attention lists only documented findings: missing TLOG coverage, the Oct 4 $10.00 EOD grand-total discrepancy, the Oct 6 $6.49 net/grand discrepancy, repeated sequence IDs (the supplied repeated payloads were identical on reinspection), and the unknown R9 device reference. Each issue states what happened, why it matters, a review step and source references. The missing-coverage item links to Store Data; other guidance does not claim to process or correct source files.

Selecting a row or View Details opens a centered Reconciliation Details modal with reported and calculated values, the available cash breakdown, related warnings and source references. The shared modal closes with its Close button, Escape or a backdrop click, restores focus and locks background scrolling. The comparison table scrolls within its panel on small screens; summary cards and cash details adapt to narrow layouts.

### Price Management

Shows DEMO DATA catalog entries with searchable item codes and names, store/department/status filters, current and proposed prices, and price differences. Summary cards distinguish the catalog count, zero pending inbox requests, documented applied item acknowledgements, and documented item/file rejections. Applied and rejected outcomes retain the ACK/REJ reference and rejection reason when available; a PARTIAL result is not shown as a full success.

The price-change form selects an existing item and accepts only a proposed price. It has no reason field because the available exchange specification does not define one. A review step precedes saving a local Draft. No request file is created or sent. ACK results are shown only to the extent confirmed by their item-level outcome; the empty inbox means requested prices cannot be verified. Details open in the shared centered modal.

### AI Features

Has two distinct views: Supplier Invoice Extraction and Ask Your Business Data. The invoice queue lists all six supplied source files with the filename, supplier, store, invoice date and number, printed total, and a review status. Displayed amounts retain the dollar notation observed in the documents; the currency code is not specified. The invoice table and centered Invoice Review modal use manually recorded observations from the dataset audit, not AI-extracted values. Unavailable line detail, tax, or other fields are labeled Not Available, and no confidence score is shown. The Cascade $10 total discrepancy and Greenline handwritten receiving note remain explicit review warnings. The modal separates source observations from a local review confirmation and has no posting action.

The invoice file area accepts local PDF and JPG selections or drops to demonstrate the supplied document formats. It does not upload, open, or process file contents. Review and Confirm update only temporary page state, indicate that the confirmation is limited to the current browser session, and never modify source files.

Ask Your Business Data presents suggested questions and fixed illustrative answers grounded in `docs/data-audit.md`. Supported examples identify their audit section; questions without a confirmed answer return “I cannot verify this from the available data.” No model, OpenAI API, external service, or live database is called. The demo response explicitly identifies missing transaction coverage and conflicting duplicate evidence where relevant.

## Reusable component structure

| Component/module | Responsibility |
| --- | --- |
| `layouts/AppLayout.tsx` | Responsive shell, sidebar, header, global selectors and persistent demo-data notice |
| `app/routes.ts` | The five allowed navigation routes and their labels/icons |
| `components/Icon.tsx` | Small inline SVG icon set; no icon package dependency |
| `components/PageHeader.tsx` | Shared title, context and page actions |
| `components/StatusBadge.tsx` | Accessible text status with color treatment |
| `components/Modal.tsx` | Shared responsive dialog with Escape/backdrop close, focus handling and background scroll lock |
| `components/DataTable.tsx` | Keyboard-focusable, horizontally scrollable table and empty message |
| `components/FilterBar.tsx` | Shared search/filter/action arrangement |
| `components/EmptyState.tsx` | No-selection/no-results presentation |
| `features/*` | Screen-level composition and local preview interactions |
| `lib/mockData.ts` | Separate illustrative values and display formatting |
| `styles.css` | Shared design tokens, component styles and responsive breakpoints |

Loading and API error components are not included because no API calls occur in this frontend phase.

## Responsive behavior

- **Desktop:** full navigation, simple business totals, readable store/file tables and clear page actions.
- **Tablet:** compact navigation and tables that scroll within their own panels.
- **Mobile:** navigation opens as a drawer, the active page title stays visible on its own header row above compact controls, summary content stacks, and tables scroll within their own panels. Detail dialogs use nearly the full screen on mobile and scroll internally. The tour opens the drawer when explaining module navigation.
- **Narrow screens:** the date input hides at very narrow widths so the store selector and help control remain usable.

The layout supports reduced motion and visible keyboard focus. Browser checks exercised the tour at desktop, tablet and mobile widths and found no page-level horizontal overflow. The headless browser used for those checks reports CSS viewport widths of about 1418px, 746px and 499px respectively.

## Guided first-time tour

The reusable tour is configured in `apps/web/src/app/guidedTourSteps.ts` and displayed by `components/GuidedTour.tsx`. It has nine steps: Welcome, store selector, business date, Dashboard, Connector, Reconciliation, Price Management, AI Features, and completion. Every title and explanation uses simple English and explains the section’s purpose, value, and basic use.

Targeted steps dim the rest of the page, outline the control being explained and place a readable tooltip nearby. The Dashboard step highlights both its navigation link and its summary area. The tour scrolls targets into view and opens the mobile navigation drawer for module steps. The welcome and completion steps use a centered dialog. Clicking outside does not dismiss the tour. Tour controls are Next, Previous, Skip Tour, Finish Tour, Start Using Application, and Take a Tour. Finish Tour closes the tour on the current page; Start Using Application closes it and opens the Dashboard.

On first visit, the app checks the `brightleaf-guided-tour-v1` localStorage key. If no value exists, it starts the tour. Skipping saves `skipped`; completing saves `completed`, so it will not start automatically again. The header's Take a Tour button replays it at any time. If browser storage is unavailable, the tour still works for the current visit.

## Mock data disclaimer

All hardcoded records, KPI amounts, file statuses, catalog proposals, notification copy and sample assistant responses are static demo presentation data. They are isolated from screen components and do not represent imported live records or a fake backend. Local changes (filters, selected rows, temporary price drafts, invoice selection/review state and chat preview) exist only in browser memory and disappear on reload.
# Phase 15 Price Management integration

The Price Management screen now reads catalog and change records from the API. It shows database-backed status totals, store/status filters, loading and retry states, an exchange-field-only draft review, and hub response details. Money is formatted from decimal strings and integer cents; frontend code does not use floating-point arithmetic for price differences. Draft submission is explicit, and the page labels the change `Submitted` while waiting for hub evidence. Only a valid ACK can display an applied status. The page does not show static price demo data or claim a successful hub application without a response.
