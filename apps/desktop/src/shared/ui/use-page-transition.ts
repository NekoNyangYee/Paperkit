import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";

const visible = { opacity: 1, transform: "none" };
const homeHidden = { opacity: 0, transform: "scale(0.985)" };
const toolsHidden = { opacity: 0, transform: "translateX(12px)" };

export function usePageTransition<T extends HTMLElement>() {
  const surface = useRef<T>(null);
  const motion = useRef<Animation | null>(null);
  const navigating = useRef(false);
  const opener = useRef<HTMLElement | null>(null);
  const homeScroll = useRef(0);
  useEffect(() => () => motion.current?.cancel(), []);

  async function transition(
    returning: boolean,
    changePage: () => void,
    target: () => HTMLElement | null,
  ) {
    const element = surface.current;
    if (!element || navigating.current) return;
    navigating.current = true;
    const viewport = element.closest<HTMLElement>("[data-workspace-scroll]");
    if (!returning) {
      opener.current =
        document.activeElement instanceof HTMLElement && element.contains(document.activeElement)
          ? document.activeElement
          : null;
      homeScroll.current = viewport?.scrollTop ?? 0;
    }
    const animate =
      !!element.animate && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    try {
      element.inert = true;
      if (animate) {
        motion.current = element.animate([visible, returning ? toolsHidden : homeHidden], {
          duration: 140,
          easing: "ease-in",
        });
        await motion.current.finished;
      }
      if (!element.isConnected) return;
      flushSync(changePage);
      if (viewport) viewport.scrollTop = returning ? homeScroll.current : 0;
      if (animate) {
        motion.current = element.animate([returning ? homeHidden : toolsHidden, visible], {
          duration: 180,
          easing: "ease-out",
        });
        await motion.current.finished;
      }
      element.inert = false;
      const focus = returning && opener.current?.isConnected ? opener.current : target();
      if (focus?.matches("h1, h2")) focus.tabIndex = -1;
      focus?.focus({ preventScroll: true });
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
    } finally {
      element.inert = false;
      navigating.current = false;
      motion.current = null;
    }
  }
  return { surface, transition };
}
