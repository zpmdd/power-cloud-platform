"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";

import { ArrowRight, CircleAlert, Eye, EyeOff, LoaderCircle, LockKeyhole, UserRound, Zap } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage, login } from "@/lib/api";

import { ThemeSwitcher } from "./header/theme-switcher";

function GridHorizon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1440 360"
      className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 w-full text-(--series-primary)"
      fill="none"
    >
      <defs>
        <path
          id="power-tower"
          d="M-34 204 -9 81 -6 18 0 0 6 18 9 81 34 204 M-6 25 -39 39 H39 L6 25 M-8 60 -51 76 H51 L8 60
             M-39 39 V50 M39 39 V50 M-51 76 V87 M51 76 V87 M-6 40 8 60 -9 76 15 111 -23 150 34 204
             M6 40 -8 60 9 76 -15 111 23 150 -34 204 M-23 150 H23 M-15 111 H15"
        />
      </defs>
      <path
        fill="currentColor"
        opacity=".045"
        d="M0 187 91 215 232 204 396 281 606 252 840 298 964 248 1052 253 1258 174 1350 193 1440 142 V360 H0Z"
      />
      <path
        fill="currentColor"
        opacity=".055"
        d="M0 272 140 242 320 297 445 285 660 320 867 300 997 320 1128 271 1316 282 1440 225 V360 H0Z"
      />
      <g stroke="currentColor" opacity=".24" strokeLinejoin="round" strokeWidth="1.6">
        <use href="#power-tower" transform="translate(186 53)" />
        <use href="#power-tower" transform="translate(1272 115) scale(.8)" />
        <path d="M0 106 Q73 134 147 103 M0 149 Q73 175 135 140 M225 103 Q768 312 1303 155 Q1368 175 1440 144" />
        <path d="M237 140 Q768 354 1313 185 Q1377 207 1440 173" />
      </g>
    </svg>
  );
}

export function Login({ notice }: { notice?: string }) {
  const username = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");

  useEffect(() => () => pending.current?.abort(), []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = username.current?.value.trim();
    const field = password.current;
    if (pending.current || !field) return;
    if (!name || !field.value.trim()) {
      setFailure("请输入账号和密码。");
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setVisible(false);
    setFailure("");
    void login(name, field.value, controller.signal).catch((error) => {
      if (controller.signal.aborted) return;
      pending.current = null;
      setBusy(false);
      setFailure(errorMessage(error));
    });
    field.value = "";
  }

  return (
    <main className="bg-background to-primary/5 relative isolate flex min-h-svh w-full min-w-0 flex-col bg-linear-to-b from-transparent">
      <GridHorizon />
      <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8 sm:py-5">
        <div className="flex items-center gap-2 text-base font-semibold">
          <span className="bg-primary text-primary-foreground flex size-9 items-center justify-center rounded-lg">
            <Zap className="size-5 fill-current" aria-hidden />
          </span>
          电力云平台
        </div>
        <ThemeSwitcher />
      </header>
      <div className="flex flex-1 items-center justify-center px-4 pt-3 pb-[clamp(24px,10svh,100px)]">
        <section className="panel w-full max-w-[460px] p-[clamp(20px,4vw,36px)]" aria-labelledby="login-title">
          <h1 id="login-title" className="text-[max(22px,1.3rem)] font-semibold">
            账号登录
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">仅供本机演示，请使用虚构账号。</p>
          <form method="post" autoComplete="off" onSubmit={submit} className="mt-5 space-y-4" aria-busy={busy}>
            <div className="space-y-1.5">
              <label htmlFor="login-username" className="block text-sm font-medium">
                账号
              </label>
              <div className="relative">
                <UserRound
                  aria-hidden
                  className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
                />
                <Input
                  ref={username}
                  id="login-username"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  disabled={busy}
                  className="h-10 min-h-[44px] pl-10"
                  placeholder="请输入账号"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="login-password" className="block text-sm font-medium">
                密码
              </label>
              <div className="relative">
                <LockKeyhole
                  aria-hidden
                  className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
                />
                <Input
                  ref={password}
                  id="login-password"
                  type={visible ? "text" : "password"}
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="none"
                  required
                  disabled={busy}
                  className="h-10 min-h-[44px] pr-11 pl-10"
                  placeholder="请输入密码"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label={visible ? "隐藏密码" : "显示密码"}
                  className="text-muted-foreground absolute inset-y-0 right-1 my-auto"
                  onClick={() => setVisible(!visible)}
                >
                  {visible ? <EyeOff /> : <Eye />}
                </Button>
              </div>
            </div>
            {failure && (
              <p role="alert" className="text-destructive flex items-start gap-2 text-sm wrap-anywhere">
                <CircleAlert className="mt-0.5 size-4 shrink-0" />
                {failure}
              </p>
            )}
            {!failure && !busy && notice && (
              <p role="status" className="text-sm wrap-anywhere text-(--axis-ink)">
                {notice}
              </p>
            )}
            <Button type="submit" className="h-10 min-h-[44px] w-full gap-2 font-semibold" disabled={busy}>
              {busy ? (
                <>
                  <LoaderCircle className="motion-safe:animate-spin" />
                  正在登录…
                </>
              ) : (
                <>
                  登录
                  <ArrowRight />
                </>
              )}
            </Button>
          </form>
          <p className="text-muted-foreground mt-5 text-center text-xs">刷新页面后需重新登录</p>
        </section>
      </div>
    </main>
  );
}
