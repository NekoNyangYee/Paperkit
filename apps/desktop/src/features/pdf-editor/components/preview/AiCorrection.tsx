import "./ai-correction.css";

export const aiCorrectionLabel = "AI 텍스트 추출";
export const aiCorrectionButtonClass = "ai-correction-button";

export function AiSparkles({ animated = false }: { animated?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 32"
      className={animated ? "ai-sparkles ai-sparkles--animated" : "ai-sparkles"}
      fill="currentColor"
    >
      <path d="M13 3.5c1.05 5.16 3.33 7.42 8.5 8.5-5.17 1.08-7.45 3.34-8.5 8.5-1.05-5.16-3.33-7.42-8.5-8.5 5.17-1.08 7.45-3.34 8.5-8.5Z" />
      <path d="M24.5 14c.7 3.42 2.1 4.82 5.5 5.5-3.4.68-4.8 2.08-5.5 5.5-.7-3.42-2.1-4.82-5.5-5.5 3.4-.68 4.8-2.08 5.5-5.5Z" />
      <path d="M7.5 20.5c.51 2.48 1.49 3.46 4 4-2.51.54-3.49 1.52-4 4-.51-2.48-1.49-3.46-4-4 2.51-.54 3.49-1.52 4-4Z" />
    </svg>
  );
}

export function AiCorrectionProgress({ step }: { step: 1 | 2 }) {
  return (
    <div
      role="status"
      className="flex flex-col items-center gap-3 text-sm font-semibold text-violet-950"
    >
      <AiSparkles animated />
      <span>
        {step === 1 ? "1/2 글자를 추출하고 있어요…" : "2/2 맞춤법·띄어쓰기를 보정하고 있어요…"}
      </span>
    </div>
  );
}
