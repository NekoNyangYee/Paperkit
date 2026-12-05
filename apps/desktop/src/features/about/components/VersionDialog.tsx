import { Button } from "@/shared/ui/button";
import { useCallback, useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { Download, Info, LoaderCircle, RefreshCw, X } from "lucide-react";
import appIcon from "../../../../app-icon.svg";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/shared/ui/dialog";
import { userErrorMessage } from "@/shared/lib/errors";
import { LoadingStatus } from "@/shared/ui/loading-status";
import { IconButton } from "@/shared/ui/icon-button";
import { compareVersions, latestRelease } from "@/features/about/lib/releases";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { downloadUpdate, installUpdate } from "@/features/about/lib/updater";
import { approveAppExit } from "@/shared/desktop/app-exit";
import { PrivacyPolicy } from "./PrivacyPolicy";

export function VersionDialog({
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
} = {}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  function setOpen(value: boolean) {
    setInternalOpen(value);
    onOpenChange?.(value);
  }
  const [dismissedTag, setDismissedTag] = useState<string | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [release, setRelease] = useState<Awaited<ReturnType<typeof latestRelease>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatePhase, setUpdatePhase] = useState<"idle" | "downloading" | "ready" | "installing">(
    "idle",
  );
  const [percent, setPercent] = useState<number | null>(null);
  const [readyTag, setReadyTag] = useState<string | null>(null);
  const updating = useRef(false);
  const skipNextCheck = useRef(false);
  const pending = useRef<AbortController | null>(null);
  function changeOpen(value: boolean) {
    setOpen(value);
    if (release) setDismissedTag(release.tag);
    if (!value) {
      pending.current?.abort();
      pending.current = null;
      setLoading(false);
    }
  }
  const check = useCallback(async () => {
    if (updating.current) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const timeout = setTimeout(() => controller.abort(), 10000);
    setLoading(true);
    setError(null);
    try {
      if (isTauri()) setVersion(await getVersion());
      if (controller.signal.aborted) return;
      const result = await latestRelease("NekoNyangYee/Paperkit", controller.signal);
      if (pending.current !== controller) return;
      setRelease(result);
    } catch (cause) {
      if (pending.current === controller) {
        setRelease(null);
        setError(userErrorMessage(cause, "update"));
      }
    } finally {
      clearTimeout(timeout);
      if (pending.current === controller) setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (isTauri()) void check();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [check]);
  useEffect(() => {
    if (open) {
      if (skipNextCheck.current) skipNextCheck.current = false;
      else void check();
    }
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [open, check]);
  const comparison = release && version ? compareVersions(release.tag, version) : null;
  const available = comparison !== null && comparison > 0 && !!release?.downloadUrl;
  const ready = available && readyTag === release?.tag;
  const downloading = updatePhase === "downloading";
  const installing = updatePhase === "installing";
  async function update() {
    if (!release?.downloadUrl || updating.current) return;
    updating.current = true;
    setError(null);
    try {
      if (readyTag === release.tag) {
        skipNextCheck.current = true;
        changeOpen(false);
        if (!(await approveAppExit())) {
          setOpen(true);
          return;
        }
        setOpen(true);
        setUpdatePhase("installing");
        await installUpdate();
      } else {
        setReadyTag(null);
        setUpdatePhase("downloading");
        setPercent(null);
        await downloadUpdate(release.tag, ({ downloaded, total }) => {
          setPercent(total ? Math.min(100, Math.floor((downloaded / total) * 100)) : null);
        });
        setReadyTag(release.tag);
        setUpdatePhase("ready");
      }
    } catch (cause) {
      setOpen(true);
      setReadyTag(null);
      setUpdatePhase("idle");
      setError(userErrorMessage(cause, "update"));
    } finally {
      updating.current = false;
    }
  }
  function statusText() {
    if (error) return error;
    if (downloading)
      return percent === null ? "업데이트를 내려받고 있습니다." : `다운로드 중 ${percent}%`;
    if (installing) return "업데이트를 적용하고 있습니다.";
    if (ready) return "재시작하면 업데이트가 적용됩니다.";
    if (loading) return "새 버전을 확인하고 있습니다.";
    if (!release) return "업데이트를 확인해 주세요.";
    if (comparison === null) return `공개 버전 ${release.tag}`;
    if (comparison > 0)
      return available ? `${release.tag} 업데이트 가능` : `${release.tag} 설치 파일 준비 중`;
    return comparison === 0 ? "최신 버전입니다." : "공개 버전보다 앞선 버전입니다.";
  }
  const pendingAction = loading || downloading || installing;
  const ActionIcon = pendingAction ? LoaderCircle : ready || !available ? RefreshCw : Download;
  return (
    <>
      <div className="relative flex h-full items-center">
        {!hideTrigger && (
          <IconButton icon={Info} label="앱 버전 확인" onClick={() => changeOpen(true)} />
        )}
        {!open &&
          comparison !== null &&
          comparison > 0 &&
          release &&
          dismissedTag !== release.tag && (
            <div
              role="status"
              aria-label="새 버전 알림"
              className="absolute right-0 top-full z-[70] mt-3 w-64 rounded-2xl border border-emerald-200 bg-white p-4 text-sm shadow-lg"
            >
              <span
                aria-hidden="true"
                className="absolute -top-2 right-3 size-3.5 rotate-45 border-l border-t border-emerald-200 bg-white"
              />
              <div className="relative flex items-start justify-between gap-2">
                <p className="font-semibold text-emerald-900">새로운 버전이 나왔어요!</p>
                <Button
                  variant="ghost"
                  type="button"
                  aria-label="알림 숨기기"
                  className="rounded p-0.5 text-stone-400 hover:bg-stone-100"
                  onClick={() => setDismissedTag(release.tag)}
                >
                  <X size={15} />
                </Button>
              </div>
              <p className="mt-1 text-xs leading-5 text-stone-600">
                {release.tag} 버전으로 업데이트하고 새로운 기능을 만나보세요.
              </p>
              <Button
                variant="ghost"
                type="button"
                className="mt-3 rounded-lg bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900"
                onClick={() => changeOpen(true)}
              >
                <RefreshCw size={16} aria-hidden="true" /> 업데이트 확인
              </Button>
            </div>
          )}
      </div>
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent className="flex w-[min(92vw,560px)] flex-col gap-2 border border-stone-200">
          <header className="flex shrink-0 items-center gap-2 pr-9">
            <img src={appIcon} alt="Paperkit 로고" className="size-10" />
            <div className="min-w-0">
              <DialogTitle className="p-0 text-lg font-semibold">Paperkit 앱 정보</DialogTitle>
              <DialogDescription className="text-xs text-stone-600">
                {version
                  ? `현재 버전 ${version}`
                  : isTauri()
                    ? "현재 버전 확인 중…"
                    : "데스크톱 앱에서 버전 확인 가능"}
              </DialogDescription>
            </div>
          </header>
          <div className="flex shrink-0 items-center justify-between gap-2 rounded-panel bg-stone-50 p-panel">
            <p
              role="status"
              className={error ? "min-w-0 text-sm text-red-700" : "min-w-0 text-sm text-stone-700"}
            >
              {statusText()}
            </p>
            <Button
              size="sm"
              className="w-28 px-2"
              variant={available && !loading ? "default" : "outline"}
              disabled={pendingAction}
              onClick={() => (available ? void update() : void check())}
            >
              <ActionIcon
                size={14}
                aria-hidden="true"
                className={pendingAction ? "motion-safe:animate-spin" : undefined}
              />
              {loading
                ? "확인 중"
                : downloading
                  ? "다운로드 중"
                  : installing
                    ? "적용 중"
                    : ready
                      ? "재시작"
                      : available
                        ? "업데이트"
                        : "업데이트 확인"}
            </Button>
          </div>
          <section aria-label="릴리스 노트" className="flex min-h-0 flex-col gap-2 py-2">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold">릴리스 노트</h3>
              {!loading && release?.published && (
                <time dateTime={release.published} className="text-xs tabular-nums text-stone-500">
                  {new Date(release.published).toLocaleDateString("ko-KR")}
                </time>
              )}
            </div>
            <div
              tabIndex={0}
              aria-label="릴리스 노트 내용"
              className="release-notes h-[min(36vh,18rem)] min-h-16 overflow-y-auto overscroll-contain pr-2 text-sm"
            >
              {loading ? (
                <div className="grid h-full place-items-center">
                  <LoadingStatus>릴리스 노트를 불러오는 중…</LoadingStatus>
                </div>
              ) : release ? (
                <Markdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    a: ({ href, children }) => {
                      let url: URL;
                      try {
                        url = new URL(href ?? "", "https://github.com/NekoNyangYee/Paperkit/");
                      } catch {
                        return <span>{children}</span>;
                      }
                      if (!href || !["https:", "http:"].includes(url.protocol))
                        return <span>{children}</span>;
                      return (
                        <a
                          href={url.href}
                          onClick={async (event) => {
                            event.preventDefault();
                            try {
                              await openUrl(url.href);
                            } catch {
                              setError("링크를 열지 못했습니다.");
                            }
                          }}
                        >
                          {children}
                        </a>
                      );
                    },
                    img: ({ alt }) => <span>{alt}</span>,
                  }}
                >
                  {release.notes || "릴리즈 설명이 없습니다."}
                </Markdown>
              ) : (
                <p className="text-stone-500">릴리스 노트를 불러올 수 없습니다.</p>
              )}
            </div>
          </section>
          <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-stone-200 pt-2">
            <PrivacyPolicy />
            <Button
              variant="ghost"
              size="icon"
              aria-label="GitHub 저장소 열기"
              title="GitHub 저장소 열기"
              onClick={async () => {
                try {
                  await openUrl("https://github.com/NekoNyangYee/Paperkit");
                } catch {
                  setError("GitHub 저장소를 열지 못했습니다.");
                }
              }}
            >
              <svg
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M12 .8a11.2 11.2 0 0 0-3.54 21.83c.56.1.77-.24.77-.54v-2.1c-3.12.68-3.78-1.32-3.78-1.32-.51-1.3-1.25-1.65-1.25-1.65-1.02-.7.08-.68.08-.68 1.13.08 1.73 1.16 1.73 1.16 1 1.72 2.62 1.22 3.26.93.1-.73.39-1.22.71-1.5-2.49-.28-5.1-1.24-5.1-5.54 0-1.22.44-2.22 1.15-3-.12-.28-.5-1.42.11-2.96 0 0 .94-.3 3.08 1.15a10.7 10.7 0 0 1 5.6 0c2.14-1.45 3.08-1.15 3.08-1.15.61 1.54.23 2.68.11 2.96.71.78 1.15 1.78 1.15 3 0 4.31-2.62 5.25-5.12 5.53.4.35.76 1.03.76 2.08v3.09c0 .3.2.65.77.54A11.2 11.2 0 0 0 12 .8Z" />
              </svg>
            </Button>
          </footer>
        </DialogContent>
      </Dialog>
    </>
  );
}
