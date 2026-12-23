"use client";

/**
 * What a reader clicks to sign in, and the menu with their name once they have.
 *
 * It asks the server who the reader is and shows the answer. It holds no token
 * and gates nothing: every published page is open to whoever has its address.
 */

import { LogIn, LogOut, User } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HINT_VALUE, hintCookie } from "@/lib/session-hint";

interface Reader {
  readonly id: string;
  readonly name: string | null;
  readonly email: string | null;
}

/** Most readers are signed out, and their pages ask the server nothing. */
function mayBeSignedIn(basePath: string): boolean {
  return document.cookie.split("; ").includes(`${hintCookie(basePath)}=${HINT_VALUE}`);
}

/** Undefined when there was no answer, which says nothing about the reader. */
async function askWho(basePath: string): Promise<Reader | null | undefined> {
  try {
    const response = await fetch(`${basePath}/api/me/`, { cache: "no-store" });
    if (!response.ok) return undefined;
    const answer = (await response.json()) as { signedIn: boolean; reader?: Reader };
    return answer.signedIn ? answer.reader : null;
  } catch {
    return undefined;
  }
}

export function SignInMenu({ basePath }: { readonly basePath: string }): React.ReactElement {
  // Read after mount, never during render: the page was built before anyone
  // signed in, so it cannot hold the answer.
  const [reader, setReader] = useState<Reader | null>(null);
  const [ready, setReady] = useState(false);
  const signOut = useRef<HTMLFormElement>(null);

  useEffect(() => {
    let current = true;
    async function check(): Promise<void> {
      if (!mayBeSignedIn(basePath)) {
        setReader(null);
        setReady(true);
        return;
      }
      const answer = await askWho(basePath);
      if (!current) return;
      if (answer !== undefined) setReader(answer);
      setReady(true);
    }
    void check();
    // The browser's Back button can bring a page back as it was before the
    // reader signed out, and another tab can sign them out of this one.
    const restored = (event: PageTransitionEvent): void => {
      if (event.persisted) void check();
    };
    const seen = (): void => {
      if (document.visibilityState === "visible") void check();
    };
    window.addEventListener("pageshow", restored);
    document.addEventListener("visibilitychange", seen);
    return () => {
      current = false;
      window.removeEventListener("pageshow", restored);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [basePath]);

  // Hold the space until then, so the navbar does not jump.
  if (!ready) return <div className="h-8 w-20" aria-hidden />;

  if (reader === null) {
    return (
      <Button asChild variant="outline" size="sm">
        <a
          href={`${basePath}/auth/login/`}
          onClick={(event) => {
            const { pathname, search, hash } = window.location;
            const from = encodeURIComponent(pathname + search + hash);
            event.currentTarget.href = `${basePath}/auth/login/?returnTo=${from}`;
          }}
        >
          <LogIn className="size-4" aria-hidden />
          Sign in
        </a>
      </Button>
    );
  }

  const label = reader.name ?? reader.email ?? "Signed in";
  return (
    <>
      {/* Outside the menu, which is gone from the page by the time it is sent. */}
      <form ref={signOut} method="post" action={`${basePath}/auth/logout/`} hidden />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={`Signed in as ${label}`}>
            <User className="size-4" aria-hidden />
            <span className="max-w-32 truncate">{label}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-56">
          <DropdownMenuLabel className="font-normal">
            <span className="block truncate text-sm font-medium">{label}</span>
            {reader.email !== null && reader.email !== label ? (
              <span className="text-muted-foreground block truncate text-xs">{reader.email}</span>
            ) : null}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => signOut.current?.submit()}>
            <LogOut className="size-4" aria-hidden />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
