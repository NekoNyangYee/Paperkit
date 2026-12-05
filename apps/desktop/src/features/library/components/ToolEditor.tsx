import { useRef, useState } from "react";
import { Button } from "@/shared/ui/button";
import { Input, Textarea } from "@/shared/ui/input";
import { ActionButton } from "@/shared/ui/action-button";
import { useConfirmDialog } from "@/shared/ui/confirm-dialog";
import { useSignatureCanvas } from "@/features/pdf-editor/components/stamps/use-signature-canvas";
import { signaturePng } from "@/features/pdf-editor/lib/stamps/canvas";
import { UserFacingError, type ErrorContext } from "@/shared/lib/errors";
import type { LibraryTool, NewTool } from "../lib/api";
import { readToolImage } from "../lib/tool-image";

export function ToolEditor({
  tool,
  busy,
  perform,
  onSave,
  onCancel,
}: {
  tool: LibraryTool;
  busy: boolean;
  perform: (task: () => Promise<void>, context: ErrorContext) => Promise<void>;
  onSave: (draft: NewTool) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(tool.name);
  const [content, setContent] = useState(tool.content);
  const [fileName, setFileName] = useState(tool.fileName);
  const [useOriginal, setUseOriginal] = useState(false);
  const [imageStatus, setImageStatus] = useState<"loading" | "ready" | "error">("loading");
  const original = useRef<HTMLImageElement>(null);
  const editOriginal = useConfirmDialog({
    kind: "warning",
    title: "기존 서명 위에 그릴까요?",
    description:
      "기존 서명은 한 장의 이미지여서 이전 획을 따로 고칠 수 없습니다. 새 획을 더해 저장하면 기존 서명이 교체되며, 확대했을 때 선이 흐려 보일 수 있습니다.",
  });
  const applying = useRef(false);
  const file = useRef<HTMLInputElement>(null);
  const { canvas, setCanvas, empty } = useSignatureCanvas(applying);
  const drawing = tool.kind === "signature";
  const changed =
    name.trim() !== tool.name ||
    content !== tool.content ||
    fileName !== tool.fileName ||
    (drawing && !empty);
  const canSave =
    name.trim() &&
    content.trim() &&
    changed &&
    (!drawing || ((!useOriginal || imageStatus === "ready") && (!empty || useOriginal)));
  return (
    <form
      aria-label="도구 수정"
      className="flex flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave || busy) return;
        void perform(async () => {
          let saved = content;
          if (drawing && canvas && !empty) {
            applying.current = true;
            try {
              const { png, url } = signaturePng(canvas, useOriginal ? original.current : null);
              if (png.length > 1048576)
                throw new UserFacingError("서명을 조금 간단하게 그려 주세요.");
              saved = url;
            } finally {
              applying.current = false;
            }
          }
          await onSave({
            name: name.trim(),
            kind: tool.kind,
            content: saved,
            ...(fileName ? { fileName } : {}),
          });
        }, "toolSave");
      }}
    >
      <fieldset disabled={busy} className="flex min-w-0 flex-1 flex-col gap-2">
        <label className="grid gap-1 text-xs text-stone-600">
          이름
          <Input
            autoFocus
            required
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {tool.kind === "signature" ? (
          <>
            <div className="overflow-hidden rounded-panel border border-stone-300 bg-white">
              <div className="relative aspect-[3/1]">
                {useOriginal && (
                  <img
                    ref={original}
                    src={tool.content}
                    alt="편집 바탕으로 불러온 기존 서명"
                    className="pointer-events-none absolute inset-0 size-full object-contain"
                    onLoad={() => setImageStatus("ready")}
                    onError={() => setImageStatus("error")}
                  />
                )}
                <canvas
                  ref={setCanvas}
                  aria-label="서명 그리기 영역"
                  className="relative block size-full touch-none"
                  style={{ pointerEvents: busy ? "none" : undefined }}
                />
              </div>
            </div>
            {useOriginal && imageStatus === "error" && (
              <p role="alert" className="text-xs text-red-700">
                기존 서명을 불러오지 못했습니다. 빈 배경으로 돌아가 다시 시도해 주세요.
              </p>
            )}
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={async () => {
                if (useOriginal) setUseOriginal(false);
                else if (await editOriginal.confirm()) {
                  setImageStatus("loading");
                  setUseOriginal(true);
                }
              }}
            >
              {useOriginal ? "빈 배경으로 돌아가기" : "기존 서명에서 수정"}
            </Button>
            {editOriginal.dialog}
          </>
        ) : tool.kind === "image" ? (
          <>
            <img
              src={content}
              alt="수정할 도구 미리보기"
              className="max-h-[48vh] w-full object-contain"
            />
            <input
              type="file"
              ref={file}
              aria-label="바꿀 이미지"
              className="sr-only"
              tabIndex={-1}
              accept="image/png,image/jpeg,image/webp,image/bmp"
              onChange={(e) => {
                const next = e.target.files?.[0];
                e.target.value = "";
                if (next)
                  void perform(async () => {
                    setContent(await readToolImage(next));
                    setFileName(next.name);
                  }, "image");
              }}
            />
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              onClick={() => file.current?.click()}
            >
              이미지 변경
            </Button>
          </>
        ) : (
          <label className="flex flex-1 flex-col gap-1 text-xs text-stone-600">
            {tool.kind === "watermark" ? "워터마크 문구" : "내용"}
            <Textarea
              className="flex-1"
              required
              rows={6}
              maxLength={4000}
              value={content}
              onChange={(e) => setContent(e.target.value)}
            />
          </label>
        )}
      </fieldset>
      <div role="group" aria-label="도구 작업" className="mt-auto flex justify-end gap-2 pt-2">
        <Button size="sm" variant="link" disabled={busy} onClick={onCancel}>
          취소
        </Button>
        <ActionButton
          action="save"
          type="submit"
          size="sm"
          busy={busy}
          disabled={!canSave || busy}
        />
      </div>
    </form>
  );
}
