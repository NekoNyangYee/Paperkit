import { useEffect, useRef, useState, type RefObject } from "react";
import SignaturePad from "signature_pad";
import { canvasContext } from "@/features/pdf-editor/lib/stamps/canvas";

export function useSignatureCanvas(applying: RefObject<boolean>) {
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const pad = useRef<SignaturePad | null>(null);
  const [empty, setEmpty] = useState(true);
  useEffect(() => {
    const element = canvas;
    if (!element) return;
    const instance = new SignaturePad(element, { minWidth: 1, maxWidth: 3, penColor: "#172033" });
    pad.current = instance;
    instance.addEventListener("endStroke", () => setEmpty(instance.isEmpty()));
    let previousWidth = 0;
    let previousHeight = 0;
    const resize = () => {
      if (applying.current) return;
      const bounds = element.getBoundingClientRect();
      const width = bounds.width || 600;
      const height = bounds.height || width * 0.4;
      if (width === previousWidth && height === previousHeight) return;
      const data = instance.toData();
      const scale = previousWidth ? width / previousWidth : 1;
      const scaleY = previousHeight ? height / previousHeight : 1;
      previousWidth = width;
      previousHeight = height;
      const ratio = Math.max(1, Math.min(window.devicePixelRatio || 1, 3));
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      canvasContext(element).setTransform(ratio, 0, 0, ratio, 0, 0);
      instance.clear();
      instance.fromData(
        data.map((group) => ({
          ...group,
          points: group.points.map((point) => ({
            ...point,
            x: point.x * scale,
            y: point.y * scaleY,
          })),
        })),
      );
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => {
      observer.disconnect();
      instance.off();
      pad.current = null;
    };
  }, [canvas, applying]);
  return { canvas, setCanvas, pad, empty, setEmpty };
}
