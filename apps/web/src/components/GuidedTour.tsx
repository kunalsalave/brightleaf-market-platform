import { useEffect, useState, type CSSProperties } from "react";
import { guidedTourSteps } from "../app/guidedTourSteps";

interface GuidedTourProps {
  open: boolean;
  stepIndex: number;
  onNext: () => void;
  onPrevious: () => void;
  onSkip: () => void;
  onFinish: () => void;
  onComplete: () => void;
}

interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export function GuidedTour({ open, stepIndex, onNext, onPrevious, onSkip, onFinish, onComplete }: GuidedTourProps) {
  const step = guidedTourSteps[stepIndex];
  const [spotlights, setSpotlights] = useState<SpotlightRect[]>([]);
  const targetKey = (step?.targets ?? (step?.target ? [step.target] : [])).join("|");

  useEffect(() => {
    const targetKeys = targetKey ? targetKey.split("|") : [];
    if (!open || targetKeys.length === 0) {
      setSpotlights([]);
      return;
    }

    setSpotlights([]);
    let cancelled = false;
    let timer = 0;
    let attempts = 0;

    const findTarget = () => {
      if (cancelled) return;
      const targets = targetKeys.map((key) => document.querySelector<HTMLElement>(`[data-tour="${key}"]`));
      if (targets.every((target): target is HTMLElement => Boolean(target))) {
        const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
        targets.forEach((target) => target.scrollIntoView({ block: "nearest", inline: "nearest", behavior }));
        timer = window.setTimeout(() => {
          if (cancelled) return;
          const rects = targets.map((target) => target.getBoundingClientRect());
          if (rects.every((rect) => rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= window.innerWidth)) {
            setSpotlights(rects.map((rect) => ({ top: rect.top, left: rect.left, width: rect.width, height: rect.height })));
            return;
          }
          attempts += 1;
          if (attempts < 30) timer = window.setTimeout(findTarget, 100);
        }, 120);
        return;
      }
      attempts += 1;
      if (attempts < 30) timer = window.setTimeout(findTarget, 100);
    };

    findTarget();
    const reposition = () => {
      const targets = targetKeys.map((key) => document.querySelector<HTMLElement>(`[data-tour="${key}"]`));
      if (!targets.every((target): target is HTMLElement => Boolean(target))) return;
      const rects = targets.map((target) => target.getBoundingClientRect());
      if (rects.every((rect) => rect.width && rect.height)) {
        setSpotlights(rects.map((rect) => ({ top: rect.top, left: rect.left, width: rect.width, height: rect.height })));
      }
    };
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open, targetKey]);

  if (!open || !step) return null;

  const isCentered = step.welcome || step.complete || spotlights.length === 0;
  const smallScreen = window.innerWidth < 600;
  const tooltipStyle: CSSProperties = {};
  const spotlight = spotlights[0];
  if (!isCentered && spotlight) {
    const tooltipWidth = Math.min(360, window.innerWidth - 32);
    tooltipStyle.width = tooltipWidth;
    if (smallScreen) {
      tooltipStyle.left = 16;
      tooltipStyle.bottom = 16;
    } else if (step.target?.startsWith("nav-")) {
      tooltipStyle.left = Math.max(spotlight.left + spotlight.width + 16, 92);
      tooltipStyle.left = Math.min(Number(tooltipStyle.left), window.innerWidth - tooltipWidth - 16);
      tooltipStyle.top = Math.max(16, Math.min(spotlight.top, window.innerHeight - 280));
    } else {
      tooltipStyle.left = Math.max(16, Math.min(spotlight.left, window.innerWidth - tooltipWidth - 16));
      const below = spotlight.top + spotlight.height + 16;
      tooltipStyle.top = below + 250 <= window.innerHeight ? below : Math.max(16, spotlight.top - 230);
    }
  }

  return (
    <div className={`tour-layer ${isCentered ? "tour-layer-centered" : ""}`} role="presentation" onClick={(event) => event.preventDefault()}>
      {spotlights.length > 0 && !isCentered && (
        <>
          <svg className="tour-mask" aria-hidden="true">
            <defs><mask id="tour-spotlight-mask"><rect width="100%" height="100%" fill="white" />{spotlights.map((rect, index) => <rect key={index} x={rect.left} y={rect.top} width={rect.width} height={rect.height} rx="9" fill="black" />)}</mask></defs>
            <rect width="100%" height="100%" fill="rgb(12 20 35 / 68%)" mask="url(#tour-spotlight-mask)" />
          </svg>
          {spotlights.map((rect, index) => <div key={index} className="tour-spotlight" aria-hidden="true" style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }} />)}
        </>
      )}
      <section
        className={`tour-card ${isCentered ? "tour-card-centered" : "tour-card-positioned"}`}
        style={tooltipStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby="guided-tour-title"
        aria-describedby="guided-tour-description"
      >
        <div className="tour-progress" aria-label={`Step ${stepIndex + 1} of ${guidedTourSteps.length}`}>
          <span>STEP {stepIndex + 1} OF {guidedTourSteps.length}</span>
          <div aria-hidden="true"><i style={{ width: `${((stepIndex + 1) / guidedTourSteps.length) * 100}%` }} /></div>
        </div>
        <h2 id="guided-tour-title">{step.title}</h2>
        <p id="guided-tour-description">{step.description}</p>
        <div className="tour-actions">
          {stepIndex > 0 && <button className="button button-secondary" onClick={onPrevious}>Previous</button>}
          {step.complete ? (
            <>
              <button className="button button-secondary" onClick={onFinish}>Finish Tour</button>
              <button className="button button-primary" onClick={onComplete}>Start Using Application</button>
            </>
          ) : (
            <>
              <button className="button button-primary" onClick={onNext}>Next</button>
              <button className="button button-secondary" onClick={onSkip}>Skip Tour</button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
