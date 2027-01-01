"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { InviteCreated, Role } from "@kash/contract";
import { Button } from "@/components/ui/button";
import { Card, ErrorText, Field, Input, Select } from "@/components/ui";
import { api } from "@/lib/api";
import { useBudget, useLoad } from "@/components/use-budget";

const msg = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong";

function Badge({ role }: { role: Role }) {
  return (
    <span className="rounded-full bg-muted px-2 py-0.5 text-xs">{role}</span>
  );
}

export function MembersView({
  budgetId,
  userId,
}: {
  budgetId: string;
  userId: string;
}) {
  const router = useRouter();
  const { budget, online } = useBudget(budgetId);
  const isOwner = budget?.role === "owner";
  const members = useLoad(
    () => api.listMembers({ params: { budgetId } }),
    [budgetId],
  );
  const invites = useLoad(
    () =>
      isOwner
        ? api.listInvites({ params: { budgetId } })
        : Promise.resolve({ items: [] }),
    [budgetId, isOwner],
  );
  const [error, setError] = useState<string>();
  const [created, setCreated] = useState<InviteCreated>();
  const [copied, setCopied] = useState(false);
  const [transferTo, setTransferTo] = useState<string>();

  const act = async (fn: () => Promise<unknown>, after?: () => void) => {
    setError(undefined);
    try {
      await fn();
      members.reload();
      invites.reload();
      after?.();
    } catch (e) {
      setError(msg(e));
    }
  };

  async function invite(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setCopied(false);
    setCreated(undefined);
    await act(async () => {
      setCreated(
        await api.createInvite({
          params: { budgetId },
          body: {
            email: String(data.get("email")),
            role: String(data.get("role")) as "editor" | "viewer",
          },
        }),
      );
      form.reset();
    });
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const leave = () =>
    act(
      () => api.removeMember({ params: { budgetId, userId } }),
      () => router.push("/app"),
    );

  const owners =
    members.data?.items.filter(m => m.role === "owner").length ?? 0;
  const dateOf = (iso: string) => iso.slice(0, 10);

  return (
    <section className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold">Members</h1>
      {!online ? (
        <p className="text-sm text-muted-foreground">
          You are offline. Changes to members are disabled until you reconnect.
        </p>
      ) : null}
      <ErrorText>{error}</ErrorText>

      <ul className="flex flex-col gap-2" aria-label="Members">
        {members.data?.items.map(m => (
          <li
            key={m.userId}
            className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3"
          >
            <div className="min-w-0 flex-1">
              <div className="font-medium">
                {m.name} {m.userId === userId ? "(you)" : ""}
              </div>
              <div className="truncate text-sm text-muted-foreground">
                {m.email} · joined {dateOf(m.joinedAt)}
              </div>
            </div>
            {isOwner ? (
              <Select
                className="w-32"
                aria-label={`Role of ${m.name}`}
                value={m.role}
                disabled={!online}
                onChange={e =>
                  void act(() =>
                    api.updateMember({
                      params: { budgetId, userId: m.userId },
                      body: { role: e.target.value as Role },
                    }),
                  )
                }
              >
                <option value="owner">owner</option>
                <option value="editor">editor</option>
                <option value="viewer">viewer</option>
              </Select>
            ) : (
              <Badge role={m.role} />
            )}
            {isOwner && m.userId !== userId ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!online}
                  aria-label={`Transfer ownership to ${m.name}`}
                  onClick={() => setTransferTo(m.userId)}
                >
                  Make owner
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!online}
                  aria-label={`Remove ${m.name}`}
                  onClick={() =>
                    void act(() =>
                      api.removeMember({
                        params: { budgetId, userId: m.userId },
                      }),
                    )
                  }
                >
                  Remove
                </Button>
              </>
            ) : null}
          </li>
        ))}
      </ul>

      {transferTo ? (
        <Card role="alertdialog" aria-label="Transfer ownership">
          <p className="mb-3 text-sm">
            Make {members.data?.items.find(m => m.userId === transferTo)?.name}{" "}
            an owner? Owners can manage members and delete the budget.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() =>
                void act(
                  () =>
                    api.transferOwnership({
                      params: { budgetId, userId: transferTo },
                      body: { demoteSelf: false },
                    }),
                  () => setTransferTo(undefined),
                )
              }
            >
              Make owner
            </Button>
            <Button
              variant="outline"
              onClick={() =>
                void act(
                  () =>
                    api.transferOwnership({
                      params: { budgetId, userId: transferTo },
                      body: { demoteSelf: true },
                    }),
                  () => setTransferTo(undefined),
                )
              }
            >
              Make owner and make me an editor
            </Button>
            <Button variant="ghost" onClick={() => setTransferTo(undefined)}>
              Cancel
            </Button>
          </div>
        </Card>
      ) : null}

      {budget && !(isOwner && owners <= 1) ? (
        <div>
          <Button
            variant="outline"
            disabled={!online}
            onClick={() => {
              if (confirm("Leave this budget? You will lose access to it."))
                void leave();
            }}
          >
            Leave budget
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          You are the only owner. Make someone else an owner before you leave.
        </p>
      )}

      {isOwner ? (
        <>
          <h2 className="text-xl font-semibold">Invite someone</h2>
          <form onSubmit={invite} className="flex max-w-xl flex-col gap-3">
            <Field label="Email">
              <Input name="email" type="email" required autoComplete="off" />
            </Field>
            <Field label="Role">
              <Select
                name="role"
                defaultValue="editor"
                aria-label="Invite role"
              >
                <option value="editor">Editor: can add and change data</option>
                <option value="viewer">Viewer: read only</option>
              </Select>
            </Field>
            <Button type="submit" disabled={!online}>
              Create invite
            </Button>
          </form>

          {created ? (
            <Card role="status" aria-label="Invite link">
              <p className="mb-2 text-sm">
                {created.emailSent
                  ? `Invite emailed to ${created.invite.email}. You can also send this link yourself:`
                  : `No email was sent (email is not configured or failed). Send this link to ${created.invite.email}:`}
              </p>
              <div className="flex gap-2">
                <Input
                  readOnly
                  value={created.inviteUrl}
                  aria-label="Invite URL"
                />
                <Button
                  type="button"
                  onClick={() => void copy(created.inviteUrl)}
                >
                  {copied ? "Copied" : "Copy link"}
                </Button>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                This link is shown once. It works once, for that address, for 7
                days.
              </p>
            </Card>
          ) : null}

          <h2 className="text-xl font-semibold">Pending invites</h2>
          {invites.data?.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">No pending invites.</p>
          ) : null}
          <ul className="flex flex-col gap-2" aria-label="Pending invites">
            {invites.data?.items.map(i => {
              const expired = new Date(i.expiresAt).getTime() < Date.now();
              return (
                <li
                  key={i.id}
                  className="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{i.email}</div>
                    <div className="text-sm text-muted-foreground">
                      {i.role} ·{" "}
                      {expired ? "expired" : `expires ${dateOf(i.expiresAt)}`}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!online}
                    aria-label={`Resend invite to ${i.email}`}
                    onClick={() =>
                      void act(async () => {
                        setCopied(false);
                        setCreated(
                          await api.resendInvite({
                            params: { budgetId, inviteId: i.id },
                          }),
                        );
                      })
                    }
                  >
                    Resend
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!online}
                    aria-label={`Revoke invite to ${i.email}`}
                    onClick={() =>
                      void act(() =>
                        api.revokeInvite({
                          params: { budgetId, inviteId: i.id },
                        }),
                      )
                    }
                  >
                    Revoke
                  </Button>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </section>
  );
}
