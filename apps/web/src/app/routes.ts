import type { IconName } from "../components/Icon";

export interface AppRoute {
  href: string;
  label: string;
  headerTitle?: string;
  icon: IconName;
}

export const appRoutes: AppRoute[] = [
  { href: "/dashboard", label: "Dashboard", icon: "grid" },
  { href: "/connector", label: "Connector", headerTitle: "Store Data", icon: "files" },
  { href: "/reconciliation", label: "Reconciliation", icon: "scale" },
  { href: "/price-management", label: "Price Management", icon: "tag" },
  { href: "/ai-features", label: "AI Features", icon: "sparkles" },
];
