import { useLayoutEffect, useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { LANGUAGES, lang, t, type Lang } from "../lib/i18n";
import { keepSplashMark } from "../lib/splash";
import { Button, Segmented, ToolButton } from "./ui";

export function useSteps<S extends string>(first: S) {
  const [step, setStep] = useState<S>(first);
  const [trail, setTrail] = useState<S[]>([]);
  const [dir, setDir] = useState<"next" | "back">("next");
  const go = (next: S) => {
    setDir("next");
    setTrail((list) => [...list, step]);
    setStep(next);
  };
  const back = () => {
    setDir("back");
    setStep(trail[trail.length - 1] ?? first);
    setTrail((list) => list.slice(0, -1));
  };
  return { step, dir, go, back };
}

function Progress({ index, total }: { index: number; total: number }) {
  return (
    <div className="flex flex-1 gap-1" role="progressbar" aria-valuemin={1} aria-valuemax={total} aria-valuenow={index + 1} aria-label={t("Step {n} of {total}", { n: index + 1, total })}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className="track relative h-1 flex-1 overflow-hidden rounded-full bg-line">
          <span className="grain-fill absolute inset-y-0 left-0 rounded-full bg-fg transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]" style={{ width: i <= index ? "100%" : "0%" }} />
        </span>
      ))}
    </div>
  );
}

function Backdrop() {
  return (
    <>
      <div className="sky" aria-hidden />
      <div className="fixed inset-x-0 top-0 h-12" data-tauri-drag-region />
    </>
  );
}

export function OnboardingWelcome({
  mark,
  name,
  onStart,
  onSkip,
  onLanguage,
  busy,
}: {
  mark: ReactNode;
  name: string;
  onStart: () => void;
  onSkip?: () => void;
  onLanguage: (lang: Lang) => void;
  busy?: boolean;
}) {
  useLayoutEffect(keepSplashMark, []);
  return (
    <div className="relative isolate h-full">
      <Backdrop />
      <div className="fixed top-3 right-4 z-10 touch:top-[calc(env(safe-area-inset-top)+12px)]" aria-label={t("Language")} role="group">
        <Segmented items={LANGUAGES} value={lang()} onChange={onLanguage} />
      </div>
      <div className="pointer-events-none fixed inset-0 flex items-center justify-center">
        <h1 className="flex flex-col items-center gap-[18px]" aria-label={t("Welcome to {app}", { app: name })}>
          {mark}
          <span className="font-serif text-[46px] leading-none font-normal tracking-[-0.02em]">{name}</span>
        </h1>
      </div>
      <div className="onb-reveal fixed inset-x-0 top-1/2 mt-24 flex flex-col items-center px-6">
        <footer className="onb-actions">
          <div className="flex flex-col gap-2 md:w-80">
            <Button variant="primary" className="w-full" onClick={onStart}>
              {t("Let's go")}
            </Button>
            {onSkip && (
              <Button variant="ghost" className="w-full text-muted" loading={busy} onClick={onSkip}>
                {t("Set up later")}
              </Button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

export function OnboardingScreen({
  step,
  dir,
  progress,
  onBack,
  title,
  text,
  aside,
  actions,
  children,
}: {
  step: string;
  dir: "next" | "back";
  progress?: { index: number; total: number };
  onBack: () => void;
  title: string;
  text: string;
  aside?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="relative isolate flex h-full flex-col">
      <Backdrop />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-5 pt-12 pb-10 touch:pt-4 md:gap-8 md:px-8 md:pt-16 md:pb-16">
          <header className="flex flex-col gap-5">
            <div className="flex items-center gap-3">
              <ToolButton onClick={onBack} aria-label={t("Back")} title={t("Back")}>
                <ArrowLeft className="size-4 touch:size-5" />
              </ToolButton>
              {progress && <Progress index={progress.index} total={progress.total} />}
              {progress && (
                <span className="tabular text-xs text-muted">
                  {progress.index + 1}/{progress.total}
                </span>
              )}
            </div>
            <div key={step} className="anim-page flex flex-col gap-2">
              <h1 className="font-serif text-[30px] leading-[1.1] font-normal tracking-tight text-balance touch:text-[32px] md:text-[38px]">{title}</h1>
              <p className="max-w-[60ch] text-body text-pretty text-muted">{text}</p>
            </div>
          </header>
          <section key={step} data-dir={dir} className="onb-step flex min-w-0 flex-col gap-4">
            {children}
          </section>
        </div>
      </div>
      {(aside || actions) && (
        <footer className="onb-dock">
          <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 md:flex-row md:items-center md:justify-between md:gap-6 md:px-8">
            {aside ?? <span />}
            {actions && <div className="flex flex-col gap-2 md:w-64">{actions}</div>}
          </div>
        </footer>
      )}
    </div>
  );
}
