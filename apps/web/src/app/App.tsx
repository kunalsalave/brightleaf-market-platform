import { useEffect, useState } from "react";
import { AppLayout } from "../layouts/AppLayout";
import { appRoutes } from "./routes";
import { DashboardPage } from "../features/dashboard/DashboardPage";
import { ConnectorPage } from "../features/connector/ConnectorPage";
import { ReconciliationPage } from "../features/reconciliation/ReconciliationPage";
import { PriceManagementPage } from "../features/price-management/PriceManagementPage";
import { AIFeaturesPage } from "../features/ai-assistant/AIFeaturesPage";
import { GuidedTour } from "../components/GuidedTour";
import { guidedTourSteps } from "./guidedTourSteps";

const TOUR_STORAGE_KEY = "brightleaf-guided-tour-v1";

function currentPath() {
  const path = window.location.hash.replace(/^#/, "");
  return appRoutes.some((route) => route.href === path) ? path : "/dashboard";
}

export function App() {
  const [path, setPath] = useState(currentPath);
  const [store, setStore] = useState("all");
  const [businessDate, setBusinessDate] = useState("2026-10-14");
  const [tourOpen, setTourOpen] = useState(false);
  const [tourStepIndex, setTourStepIndex] = useState(0);
  const [tourRun, setTourRun] = useState(0);

  useEffect(() => {
    try {
      if (!window.localStorage.getItem(TOUR_STORAGE_KEY)) setTourOpen(true);
    } catch {
      setTourOpen(true);
    }
  }, []);

  useEffect(() => {
    const syncPath = () => setPath(currentPath());
    window.addEventListener("hashchange", syncPath);
    return () => window.removeEventListener("hashchange", syncPath);
  }, []);

  const page = (() => {
    switch (path) {
      case "/connector": return <ConnectorPage selectedStore={store} />;
      case "/reconciliation": return (
        <ReconciliationPage
          selectedStore={store}
          businessDate={businessDate}
          onStoreChange={setStore}
          onBusinessDateChange={setBusinessDate}
        />
      );
      case "/price-management": return <PriceManagementPage selectedStore={store} />;
      case "/ai-features": return <AIFeaturesPage selectedStore={store} businessDate={businessDate} />;
      default: return <DashboardPage selectedStore={store} businessDate={businessDate} />;
    }
  })();

  function startTour() {
    setTourStepIndex(0);
    setTourRun((run) => run + 1);
    setTourOpen(true);
  }

  function saveTourStatus(status: "completed" | "skipped", returnToDashboard = false) {
    try {
      window.localStorage.setItem(TOUR_STORAGE_KEY, status);
    } catch {
      // The tour still works for this visit if browser storage is unavailable.
    }
    if (returnToDashboard && status === "completed" && window.location.hash !== "#/dashboard") window.location.hash = "/dashboard";
    setTourOpen(false);
  }

  function nextTourStep() {
    const nextIndex = Math.min(tourStepIndex + 1, guidedTourSteps.length - 1);
    const nextRoute = guidedTourSteps[nextIndex]?.route;
    if (nextRoute && window.location.hash !== `#${nextRoute}`) window.location.hash = nextRoute;
    setTourStepIndex(nextIndex);
  }

  function previousTourStep() {
    const previousIndex = Math.max(tourStepIndex - 1, 0);
    const previousRoute = guidedTourSteps[previousIndex]?.route;
    if (previousRoute && window.location.hash !== `#${previousRoute}`) window.location.hash = previousRoute;
    setTourStepIndex(previousIndex);
  }

  const currentTourTarget = tourOpen ? guidedTourSteps[tourStepIndex]?.target : undefined;

  return (
    <AppLayout
      activePath={path}
      selectedStore={store}
      onStoreChange={setStore}
      businessDate={businessDate}
      onBusinessDateChange={setBusinessDate}
      onTakeTour={startTour}
      tourTarget={currentTourTarget}
    >
      {page}
      <GuidedTour
        key={tourRun}
        open={tourOpen}
        stepIndex={tourStepIndex}
        onNext={nextTourStep}
        onPrevious={previousTourStep}
        onSkip={() => saveTourStatus("skipped")}
        onFinish={() => saveTourStatus("completed")}
        onComplete={() => saveTourStatus("completed", true)}
      />
    </AppLayout>
  );
}
