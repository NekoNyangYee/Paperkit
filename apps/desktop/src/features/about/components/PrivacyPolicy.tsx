import { Button } from "@/shared/ui/button";
import { useState } from "react";
import Markdown from "react-markdown";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/shared/ui/dialog";
import policy from "@/features/about/content/privacy-policy.md?raw";

export function PrivacyPolicy() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="link"
        size="link"
        type="button"
        className="min-h-8 justify-start text-left underline"
        onClick={() => setOpen(true)}
      >
        개인정보 처리방침
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex w-[min(92vw,760px)] flex-col overflow-hidden p-0">
          <header className="flex shrink-0 items-center justify-between gap-4 border-b border-stone-200 px-6 py-4">
            <div>
              <DialogTitle className="text-lg font-semibold">개인정보 처리방침</DialogTitle>
              <DialogDescription className="sr-only">
                Paperkit의 정보 처리와 사용자 선택을 안내합니다.
              </DialogDescription>
            </div>
          </header>
          <article
            aria-label="개인정보 처리방침 내용"
            tabIndex={0}
            className="release-notes min-h-0 overflow-auto px-6 py-5 text-sm leading-7"
          >
            <Markdown skipHtml>{policy}</Markdown>
          </article>
        </DialogContent>
      </Dialog>
    </>
  );
}
