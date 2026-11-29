export interface GuidedTourStep {
  title: string;
  description: string;
  target?: string;
  targets?: string[];
  route?: string;
  welcome?: boolean;
  complete?: boolean;
}

export const guidedTourSteps: GuidedTourStep[] = [
  {
    title: "Welcome to Brightleaf Market",
    description: "Welcome to Brightleaf Market! This platform helps you manage store operations, monitor sales, compare daily totals, manage prices, and review supplier invoices. Use this tour to learn what each section does and where to find useful information.",
    welcome: true,
  },
  {
    title: "Choose a Store",
    description: "Use this selector to focus store-specific information on BL01 Riverside or BL02 Old Town. Choose All Stores to view both stores where the screen supports it. This helps you check the right store before reviewing its information.",
    target: "store-selector",
  },
  {
    title: "Choose a Business Date",
    description: "Select the business date you want to review. The selected date stays visible in the header as you move between sections, so you can keep track of the day you are reviewing.",
    target: "business-date",
  },
  {
    title: "Review the Dashboard",
    description: "The Dashboard brings key sales figures, store comparisons, and items that may need attention into one place. Read the short notes under each card, compare both stores, and use an action link to open the related section.",
    target: "nav-dashboard",
    targets: ["nav-dashboard", "dashboard-summary"],
    route: "/dashboard",
  },
  {
    title: "Check Store Data",
    description: "Store hubs generate files with sales, shift, and daily summary information. This section shows the status of example files and explains what each status means. Use the store, received-date, or status filters, then open Details to see what happened. This preview does not import files.",
    target: "nav-connector",
    route: "/connector",
  },
  {
    title: "Compare Daily Totals",
    description: "Compare calculated sales from available records with totals reported by each store. This helps you find differences or missing information. Filter by store or result, then open Details to review a check.",
    target: "nav-reconciliation",
    route: "/reconciliation",
  },
  {
    title: "Review Item Prices",
    description: "Review current prices and example proposed changes for store items. Search or filter the list, then open Details to compare prices. You can create a local preview draft, but this demo does not send price changes to a store.",
    target: "nav-price-management",
    route: "/price-management",
  },
  {
    title: "Review Invoices and Ask Questions",
    description: "Use the Invoices tab to inspect example supplier invoice information and the Questions tab to try a sample business question. This helps you see how these tools may support your work. No invoice is uploaded and no AI service is connected in this preview.",
    target: "nav-ai-features",
    route: "/ai-features",
  },
  {
    title: "You Are Ready to Begin",
    description: "You have seen the main sections and store controls. Use Previous to revisit a step, Finish Tour to close the tour, or Start Using Application to open the Dashboard.",
    complete: true,
  },
];
