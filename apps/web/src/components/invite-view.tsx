"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { InvitePreview } from "@kash/contract";
import { ApiError } from "@kash/api-client";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, ErrorText } from "@/components/ui";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth-client";

type State =
  | { kind: "loading" }
  | { kind: "invalid" }
  | { kind: "ready"; preview: InvitePreview };

/** `/invite/{token}`: who invited you to what, and as which role. */
export function InviteView({ token }: { token: string }) {
  const router = useRouter();
  const session = authClient.useSession();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [error, setError] = useState<string>();
  const [mismatch, setMismatch] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.previewInvite({ params: { token } }).then(
      preview => setState({ kind: "ready", preview }),
      () => setState({ kind: "invalid" }),
    );
  }, [token]);

  const here = `/invite/${token}`;
  const next = encodeURIComponent(here);

  async function accept() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await api.acceptInvite({ params: { token } });
      router.push(`/b/${r.budgetId}/dashboard`);
      router.refresh();
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setMismatch(true);
      else if (e instanceof ApiError && e.status === 404)
        setState({ kind: "invalid" });
      else setError(e instanceof Error ? e.message : "Could not accept");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-8">
      <h1 className="text-2xl font-bold">Budget invitation</h1>
      {state.kind === "loading" ? <p>Loading…</p> : null}
      {state.kind === "invalid" ? (
        <Card>
          <p role="alert">
            This invitation is not valid. It may have expired, been withdrawn or
            already been used. Ask the person who invited you for a new link.
          </p>
        </Card>
      ) : null}
      {state.kind === "ready" ? (
        <>
          <Card>
            <p>
              <strong>{state.preview.inviterName}</strong> invited you to{" "}
              <strong>{state.preview.budgetName}</strong> as{" "}
              <strong>{state.preview.role}</strong>.
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              Invited address: {state.preview.emailMasked}
            </p>
          </Card>
          {session.isPending ? null : session.data ? (
            mismatch ? (
              <Card>
                <p role="alert" className="text-sm">
                  You are signed in as{" "}
                  <strong>{session.data.user.email}</strong>, but this
                  invitation is for {state.preview.emailMasked}. Sign out and
                  sign in (or sign up) with the invited address.
                </p>
                <Button
                  className="mt-3"
                  variant="outline"
                  onClick={async () => {
                    await authClient.signOut();
                    router.push(`/sign-in?next=${next}`);
                    router.refresh();
                  }}
                >
                  Sign out
                </Button>
              </Card>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  Signed in as {session.data.user.email}.
                </p>
                <Button onClick={() => void accept()} disabled={busy}>
                  Accept invitation
                </Button>
              </>
            )
          ) : (
            <div className="flex flex-col gap-2">
              <p className="text-sm text-muted-foreground">
                Sign in or create an account with the invited address to accept.
              </p>
              <Link
                href={`/sign-up?next=${next}&invite=${encodeURIComponent(token)}`}
                className={buttonVariants({})}
              >
                Create an account
              </Link>
              <Link
                href={`/sign-in?next=${next}`}
                className={buttonVariants({ variant: "outline" })}
              >
                Sign in
              </Link>
            </div>
          )}
          <ErrorText>{error}</ErrorText>
        </>
      ) : null}
    </main>
  );
}
