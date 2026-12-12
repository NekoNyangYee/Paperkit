import { useRef, useState, type PointerEvent } from "react";
import type { OcrRegion } from "../../lib/ensemble/read-page";

type Point = [number, number];

export function OcrRegionPicker({
  image,
  region,
  onSelect,
  boxes,
  disabled,
}: {
  image: string;
  region: OcrRegion | null;
  boxes: OcrRegion[];
  disabled: boolean;
  onSelect: (region: OcrRegion | null) => void;
}) {
  const start = useRef<Point | null>(null);
  const [drawing, setDrawing] = useState<OcrRegion | null>(null);
  const current = drawing ?? region;
  const selection = (event: PointerEvent<HTMLDivElement>): OcrRegion => {
    const box = event.currentTarget.getBoundingClientRect();
    const clamp = (value: number) => Math.max(0, Math.min(1, value));
    const x = clamp((event.clientX - box.left) / box.width);
    const y = clamp((event.clientY - box.top) / box.height);
    const [a, b] = start.current!;
    return [Math.min(a, x), Math.min(b, y), Math.max(a, x), Math.max(b, y)];
  };
  return (
    <div
      className="relative mx-auto w-fit max-w-full touch-none select-none overflow-hidden rounded-control ring-1 ring-stone-300"
      onPointerDown={(event) => {
        if (disabled || event.button !== 0 || start.current) return;
        const box = event.currentTarget.getBoundingClientRect();
        start.current = [
          (event.clientX - box.left) / box.width,
          (event.clientY - box.top) / box.height,
        ];
        event.currentTarget.setPointerCapture(event.pointerId);
        setDrawing(selection(event));
      }}
      onPointerMove={(event) => {
        if (start.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
          setDrawing(selection(event));
        }
      }}
      onPointerUp={(event) => {
        if (!start.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const next = selection(event);
        start.current = null;
        setDrawing(null);
        onSelect(next[2] - next[0] >= 0.008 && next[3] - next[1] >= 0.008 ? next : null);
      }}
      onLostPointerCapture={() => {
        start.current = null;
        setDrawing(null);
      }}
    >
      <img
        alt="OCR 영역 선택용 PDF 미리보기"
        src={image}
        draggable={false}
        className="block max-h-[33dvh] w-auto max-w-full cursor-crosshair"
      />
      {boxes.map((box, index) => (
        <button
          type="button"
          key={index}
          aria-label={"글자 또는 이미지 박스 " + (index + 1)}
          disabled={disabled}
          className="absolute border border-dashed border-amber-700/60 hover:bg-amber-700/15 focus-visible:bg-amber-700/15"
          style={{
            left: box[0] * 100 + "%",
            top: box[1] * 100 + "%",
            width: (box[2] - box[0]) * 100 + "%",
            height: (box[3] - box[1]) * 100 + "%",
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => onSelect(box)}
        />
      ))}
      {current && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute border-2 border-emerald-700 bg-emerald-700/15"
          style={{
            left: `${current[0] * 100}%`,
            top: `${current[1] * 100}%`,
            width: `${(current[2] - current[0]) * 100}%`,
            height: `${(current[3] - current[1]) * 100}%`,
          }}
        />
      )}
    </div>
  );
}
