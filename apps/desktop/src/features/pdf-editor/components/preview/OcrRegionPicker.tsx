import type { OcrRegion } from "../../lib/ensemble/read-page";

export function OcrRegionPicker({
  aiBoxes,
  aiRegion,
  setAiRegion,
}: {
  aiBoxes: OcrRegion[];
  aiRegion: OcrRegion | null;
  setAiRegion: (region: OcrRegion | null) => void;
}) {
  return (
    <div
      className="absolute inset-0 z-30"
      role="group"
      aria-label="AI 텍스트 박스 선택"
      onClick={() => setAiRegion(null)}
    >
      {aiBoxes.map((region, index) => {
        const [l, t, r, b] = region;
        const chosen = region.join() === aiRegion?.join();
        return (
          <button
            type="button"
            key={region.join()}
            aria-label={`텍스트 박스 ${index + 1}`}
            aria-pressed={chosen}
            className={`absolute rounded-sm border border-violet-600 hover:bg-violet-500/15 focus-visible:outline-2 focus-visible:outline-violet-700 ${chosen ? "bg-violet-500/20 outline-2 outline-violet-600" : "border-dashed"}`}
            style={{
              left: l * 100 + "%",
              top: t * 100 + "%",
              width: (r - l) * 100 + "%",
              height: (b - t) * 100 + "%",
            }}
            onClick={(event) => {
              event.stopPropagation();
              setAiRegion(region);
            }}
          />
        );
      })}
    </div>
  );
}
