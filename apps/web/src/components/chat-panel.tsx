"use client";

import { useEffect, useRef, useState } from "react";
import type { AgentEvent, Proposal } from "@kash/contract";
import { Button } from "@/components/ui/button";
import { ErrorText } from "@/components/ui";
import { api } from "@/lib/api";
import { streamMessage } from "@/lib/agent";
import { Markdown } from "@/components/markdown";
import { ProposalCard } from "@/components/proposal-card";
import { WidgetCard } from "@/components/widget-card";
import { useBudget, useLoad } from "@/components/use-budget";

type Part =
  | { kind: "text"; text: string }
  | {
      kind: "tool";
      id: string;
      tool: string;
      input: unknown;
      summary?: string;
      ok?: boolean;
    }
  | { kind: "proposal"; proposal: Proposal }
  | { kind: "widget"; spec: unknown; preview: unknown };
interface Turn {
  role: "user" | "assistant";
  parts: Part[];
}

const STARTERS = [
  "How much did I spend on groceries last month?",
  "What changed between last month and this month?",
  "Show me spending by month as a chart",
];

/** Rebuild the visible turns from stored messages when a conversation is reopened. */
function fromStored(messages: { role: string; content: unknown }[]): Turn[] {
  const turns: Turn[] = [];
  for (const m of messages) {
    const c = m.content as Record<string, unknown>;
    if (m.role === "user")
      turns.push({
        role: "user",
        parts: [{ kind: "text", text: String(c.text ?? "") }],
      });
    else if (m.role === "assistant") {
      const parts: Part[] = [];
      if (c.text) parts.push({ kind: "text", text: String(c.text) });
      for (const t of (c.toolCalls as {
        id: string;
        name: string;
        input: unknown;
      }[]) ?? [])
        parts.push({ kind: "tool", id: t.id, tool: t.name, input: t.input });
      turns.push({ role: "assistant", parts });
    }
  }
  return turns;
}

export function ChatPanel({ budgetId }: { budgetId: string }) {
  const { currency, canWrite, online } = useBudget(budgetId);
  const status = useLoad(() => api.aiStatus(), []);
  const cats = useLoad(
    () => api.listCategories({ params: { budgetId } }),
    [budgetId],
  );
  const [open, setOpen] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const conv = useRef<string | undefined>(undefined);
  const abort = useRef<AbortController | undefined>(undefined);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [turns, open]);
  // A new budget is a new conversation.
  useEffect(() => {
    conv.current = undefined;
    setTurns([]);
  }, [budgetId]);

  if (!status.data?.configured) return null;
  const categoryName = (id: unknown) =>
    cats.data?.items.find(c => c.id === id)?.name ??
    (id ? "a category" : "uncategorised");

  const patchAssistant = (fn: (parts: Part[]) => Part[]) =>
    setTurns(t => {
      const last = t[t.length - 1];
      if (!last || last.role !== "assistant") return t;
      return [...t.slice(0, -1), { ...last, parts: fn(last.parts) }];
    });

  const onEvent = (e: AgentEvent) => {
    switch (e.type) {
      case "text":
        patchAssistant(parts => {
          const last = parts[parts.length - 1];
          return last?.kind === "text"
            ? [
                ...parts.slice(0, -1),
                { kind: "text", text: last.text + e.delta },
              ]
            : [...parts, { kind: "text", text: e.delta }];
        });
        break;
      case "tool_call":
        patchAssistant(parts => [
          ...parts,
          { kind: "tool", id: e.id, tool: e.tool, input: e.input },
        ]);
        break;
      case "tool_result":
        patchAssistant(parts =>
          parts.map(p =>
            p.kind === "tool" && p.id === e.id
              ? { ...p, summary: e.summary, ok: e.ok }
              : p,
          ),
        );
        break;
      case "proposal":
        patchAssistant(parts => [
          ...parts,
          { kind: "proposal", proposal: e.proposal },
        ]);
        break;
      case "widget":
        patchAssistant(parts => [
          ...parts,
          { kind: "widget", spec: e.spec, preview: e.preview },
        ]);
        break;
      case "error":
        setError(e.message);
        break;
    }
  };

  async function send(content: string) {
    const msg = content.trim();
    if (!msg || busy) return;
    setText("");
    setError(undefined);
    setBusy(true);
    setTurns(t => [
      ...t,
      { role: "user", parts: [{ kind: "text", text: msg }] },
      { role: "assistant", parts: [] },
    ]);
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      if (!conv.current)
        conv.current = (
          await api.createConversation({ params: { budgetId } })
        ).id;
      await streamMessage(budgetId, conv.current, msg, onEvent, ctl.signal);
    } catch (e) {
      if (!ctl.signal.aborted)
        setError(e instanceof Error ? e.message : "The assistant failed");
    } finally {
      setBusy(false);
    }
  }

  const reopen = async () => {
    const list = await api.listConversations({ params: { budgetId } });
    const latest = list.items[0];
    if (!latest || conv.current) return;
    const d = await api.getConversation({
      params: { budgetId, conversationId: latest.id },
    });
    conv.current = latest.id;
    setTurns(fromStored(d.messages));
  };

  const remote =
    status.data.provider !== "ollama" && status.data.provider !== "fake";

  return (
    <>
      {!open ? (
        <Button
          className="fixed bottom-20 left-4 z-30 h-11 md:bottom-4 md:h-9"
          onClick={() => {
            setOpen(true);
            void reopen();
          }}
        >
          Ask Kash
        </Button>
      ) : null}
      {open ? (
        <aside
          aria-label="Assistant"
          className="fixed inset-0 z-40 flex flex-col bg-background md:inset-y-0 md:left-auto md:right-0 md:w-[26rem] md:border-l md:border-border"
        >
          <header className="flex items-center gap-2 border-b border-border p-3">
            <h2 className="flex-1 font-semibold">Ask Kash</h2>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                conv.current = undefined;
                setTurns([]);
              }}
            >
              New chat
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Close assistant"
              onClick={() => setOpen(false)}
            >
              Close
            </Button>
          </header>
          <div
            className="flex flex-1 flex-col gap-3 overflow-y-auto p-3"
            data-testid="chat-log"
          >
            {turns.length === 0 ? (
              <div className="flex flex-col gap-2">
                <p className="text-sm text-muted-foreground">
                  Ask about your budget:
                </p>
                {STARTERS.map(s => (
                  <Button
                    key={s}
                    variant="ghost"
                    className="justify-start"
                    onClick={() => void send(s)}
                  >
                    {s}
                  </Button>
                ))}
              </div>
            ) : null}
            {turns.map((t, i) => (
              <div
                key={i}
                data-testid={t.role === "user" ? "chat-user" : "chat-assistant"}
                className={`flex flex-col gap-2 ${t.role === "user" ? "self-end rounded-lg bg-muted p-2" : ""}`}
              >
                {t.parts.map((p, n) =>
                  p.kind === "text" ? (
                    <Markdown key={n} text={p.text} />
                  ) : p.kind === "tool" ? (
                    <details
                      key={n}
                      data-testid="tool-line"
                      className="text-xs text-muted-foreground"
                    >
                      <summary>
                        {p.summary ?? `Running ${p.tool}…`}
                        {p.ok === false ? " (failed)" : ""}
                      </summary>
                      <pre className="overflow-auto">
                        {p.tool} {JSON.stringify(p.input, null, 2)}
                      </pre>
                    </details>
                  ) : p.kind === "proposal" ? (
                    <ProposalCard
                      key={n}
                      budgetId={budgetId}
                      proposal={p.proposal}
                      currency={currency}
                      canDecide={canWrite && online}
                      categoryName={categoryName}
                      onChange={np =>
                        setTurns(ts =>
                          ts.map(tt => ({
                            ...tt,
                            parts: tt.parts.map(pp =>
                              pp.kind === "proposal" && pp.proposal.id === np.id
                                ? { kind: "proposal", proposal: np }
                                : pp,
                            ),
                          })),
                        )
                      }
                    />
                  ) : (
                    <WidgetCard
                      key={n}
                      budgetId={budgetId}
                      spec={p.spec}
                      preview={p.preview}
                      currency={currency}
                    />
                  ),
                )}
              </div>
            ))}
            <div ref={end} />
          </div>
          <ErrorText>{error}</ErrorText>
          <form
            className="flex gap-2 border-t border-border p-3"
            onSubmit={e => {
              e.preventDefault();
              void send(text);
            }}
          >
            <input
              aria-label="Message"
              className="h-9 flex-1 rounded-md border border-border bg-background px-3 text-sm"
              placeholder="Ask a question…"
              value={text}
              onChange={e => setText(e.target.value)}
              disabled={busy || !online}
            />
            {busy ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => abort.current?.abort()}
              >
                Stop
              </Button>
            ) : (
              <Button type="submit" disabled={!text.trim() || !online}>
                Send
              </Button>
            )}
          </form>
          <footer className="px-3 pb-3 text-xs text-muted-foreground">
            {status.data.provider} · {status.data.model}
            {remote
              ? ". Budget data you ask about is sent to this provider."
              : ". Runs without sending data to a remote provider."}
          </footer>
        </aside>
      ) : null}
    </>
  );
}
