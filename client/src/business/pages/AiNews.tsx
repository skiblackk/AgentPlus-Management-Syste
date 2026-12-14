import { useEffect, useRef, useState } from "react";
import { ExternalLink, Newspaper, RefreshCw, SearchX, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { relativeTime } from "../format";
import { Badge, Button, Empty, Input, Loading, PageHeader, Select } from "../ui";

/**
 * The AI news desk.
 *
 * Stories are read from the world's AI newsrooms on the way in, so the list is never
 * stale by more than one refresh window. The browser asks again once a minute while
 * the page is visible — that poll is what makes a story appear within about a minute
 * of the feed carrying it, instead of hours later.
 */
/** Stories one visit may explain without being asked. Kept small on purpose: a
 * free-tier model key is a small allowance, and an open tab must not drain it. */
const AUTO_READS_PER_VISIT = 3;

export default function AiNews() {
  const utils = trpc.useUtils();
  const [query, setQuery] = useState("");
  const [source, setSource] = useState("");

  // The AI reads the newest few unread stories by itself; the queue keeps that to one
  // request at a time so the page stays responsive and the model is not hammered.
  const [queue, setQueue] = useState<number[]>([]);
  const requested = useRef(new Set<number>());
  const autoReads = useRef(0);
  /** Whether the read in flight was asked for by the page rather than by a person. */
  const autoInFlight = useRef(false);
  /** Why automatic reading stopped early, said once in plain words instead of as an error. */
  const [limitNote, setLimitNote] = useState<string | null>(null);
  // A background check stays quiet; only the button says what it found.
  const manual = useRef(false);
  const lastAuto = useRef(0);

  const feed = trpc.news.feed.useQuery(
    { q: query.trim() || undefined, source: source || undefined },
    {
      refetchInterval: () =>
        typeof document !== "undefined" && document.visibilityState === "visible" ? 60_000 : false,
    }
  );

  const analyse = trpc.news.analyse.useMutation({
    onSuccess: () => {
      setLimitNote(null);
      void utils.news.feed.invalidate();
    },
    onError: error => {
      // A rate limit or a spent daily ration is not something the reader did wrong, so
      // it is said plainly and the page stops asking instead of retrying or shouting.
      if (error.data?.code === "TOO_MANY_REQUESTS") {
        setLimitNote(error.message);
        setQueue([]);
        if (!autoInFlight.current) toast(error.message);
      } else if (error.data?.code === "PRECONDITION_FAILED") {
        // No model key on this deployment: say it once and stop asking for every story.
        setLimitNote(error.message);
        setQueue([]);
        if (!autoInFlight.current) toast.error(error.message);
      } else if (!autoInFlight.current) {
        toast.error(error.message);
      }
    },
    onSettled: () => {
      autoInFlight.current = false;
      setQueue(current => current.slice(1));
    },
  });

  const refresh = trpc.news.refresh.useMutation({
    onSuccess: async result => {
      if (manual.current) {
        manual.current = false;
        toast.success(
          result.inserted === 0
            ? "Checked every source — nothing newer yet"
            : `${result.inserted} new ${result.inserted === 1 ? "story" : "stories"}`
        );
      }
      await utils.news.feed.invalidate();
    },
    onError: error => {
      manual.current = false;
      toast.error(error.message);
    },
  });

  // The stored stories paint immediately; reading the newsrooms is asked for
  // separately, so the page never waits on eight publishers before showing anything.
  useEffect(() => {
    const data = feed.data;
    if (!data || data.setupRequired) return;
    if (!data.stale && data.items.length > 0) return;
    if (refresh.isPending) return;
    if (Date.now() - lastAuto.current < 30_000) return;
    lastAuto.current = Date.now();
    refresh.mutate();
  }, [feed.data, refresh.isPending]);

  useEffect(() => {
    const items = feed.data?.items ?? [];
    if (!items.length) return;
    const room = AUTO_READS_PER_VISIT - autoReads.current;
    if (room <= 0) return;
    const next = items
      .filter(item => !item.analysis && !requested.current.has(item.id))
      .slice(0, room)
      .map(item => item.id);
    if (!next.length) return;
    next.forEach(id => requested.current.add(id));
    autoReads.current += next.length;
    setQueue(current => [...current, ...next]);
  }, [feed.data]);

  useEffect(() => {
    if (!queue.length || analyse.isPending) return;
    autoInFlight.current = true;
    analyse.mutate({ id: queue[0], auto: true });
  }, [queue, analyse.isPending]);

  if (feed.isLoading && !feed.data) return <Loading label="Opening the AI news desk" />;
  if (feed.error) {
    return (
      <Empty
        icon={<Newspaper size={18} />}
        title="The AI news desk is unavailable"
        description={feed.error.message}
        action={<Button onClick={() => void feed.refetch()}>Try again</Button>}
      />
    );
  }
  if (feed.data?.setupRequired) {
    return (
      <Empty
        icon={<Newspaper size={18} />}
        title="One migration to go"
        description="The news table is not on this database yet. Apply drizzle/0019_ai_news.sql and this page fills up."
      />
    );
  }

  const items = feed.data?.items ?? [];
  const sources = feed.data?.sources ?? [];
  const waiting = feed.data?.unread ?? 0;
  const busyWith = analyse.isPending ? queue[0] : undefined;
  const remaining = Math.max(0, AUTO_READS_PER_VISIT - autoReads.current);

  return (
    <div>
      <PageHeader
        eyebrow="AI radar"
        title="AI news"
        description="Every AI story that matters, from newsrooms around the world, with a plain-English read on what it means for this business. Refreshes itself while this page is open."
        actions={
          <>
            <span style={{ fontSize: 11.5, color: "var(--bx-faint)" }}>
              {feed.data?.refreshedAt ? `Checked ${relativeTime(feed.data.refreshedAt)}` : "Not checked yet"}
            </span>
            <Button
              size="sm"
              icon={<RefreshCw size={13} />}
              loading={refresh.isPending}
              onClick={() => {
                manual.current = true;
                refresh.mutate();
              }}
            >
              Check now
            </Button>
          </>
        }
      />

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        <Input
          value={query}
          placeholder="Search the headlines…"
          onChange={event => setQuery(event.target.value)}
          style={{ maxWidth: 320 }}
        />
        <Select value={source} onChange={event => setSource(event.target.value)} style={{ maxWidth: 240 }}>
          <option value="">Every source</option>
          {sources.map(item => (
            <option key={item.key} value={item.key}>
              {item.label}
            </option>
          ))}
        </Select>
        <span style={{ marginLeft: "auto", alignSelf: "center", fontSize: 11.5, color: "var(--bx-faint)" }}>
          {items.length} {items.length === 1 ? "story" : "stories"}
          {waiting > 0 ? ` · ${waiting} still being read` : ""}
          {` · ${remaining} of ${AUTO_READS_PER_VISIT} auto-reads left`}
        </span>
      </div>

      {limitNote && (
        <div className="bx-card" style={{ marginBottom: 12 }}>
          <div
            className="bx-card-body"
            style={{ display: "flex", alignItems: "flex-start", gap: 10, fontSize: 12.5, lineHeight: 1.55 }}
          >
            <Sparkles size={14} style={{ marginTop: 2, flexShrink: 0 }} />
            <span style={{ color: "var(--bx-muted)" }}>{limitNote}</span>
            <Button size="sm" variant="ghost" style={{ marginLeft: "auto" }} onClick={() => setLimitNote(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      {items.length === 0 && refresh.isPending ? (
        <Loading label="Reading the world's AI newsrooms" />
      ) : items.length === 0 ? (
        <Empty
          icon={<SearchX size={18} />}
          title={query || source ? "Nothing matches that" : "No stories yet"}
          description={
            query || source
              ? "Try a broader search, or switch back to every source."
              : "The feed has not brought anything back yet. Check again in a moment."
          }
          action={
            query || source ? (
              <Button
                onClick={() => {
                  setQuery("");
                  setSource("");
                }}
              >
                Clear filters
              </Button>
            ) : (
              <Button
                loading={refresh.isPending}
                onClick={() => {
                  manual.current = true;
                  refresh.mutate();
                }}
              >
                Check the sources now
              </Button>
            )
          }
        />
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          {items.map(item => (
            <article className="bx-card" key={item.id}>
              <div className="bx-card-body">
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <Badge tone="blue">{item.sourceLabel}</Badge>
                  <span style={{ fontSize: 11.5, color: "var(--bx-faint)" }}>
                    {item.region} · {relativeTime(item.publishedAt)}
                  </span>
                  {!item.analysis && <Badge tone="amber">Awaiting the read</Badge>}
                </div>

                <h2 style={{ margin: "10px 0 6px", fontSize: 15, lineHeight: 1.4, letterSpacing: "-0.2px" }}>
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    style={{ color: "inherit", textDecoration: "none" }}
                  >
                    {item.title}
                  </a>
                </h2>

                {item.excerpt && (
                  <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.55, color: "var(--bx-muted)" }}>
                    {item.excerpt}
                  </p>
                )}

                {item.analysis ? (
                  <div style={{ marginTop: 12, display: "grid", gap: 10 }}>
                    <section>
                      <span className="bx-eyebrow">What happened</span>
                      <p style={{ margin: "4px 0 0", fontSize: 13, lineHeight: 1.6 }}>{item.analysis}</p>
                    </section>
                    {item.impact && (
                      <section style={{ borderLeft: "2px solid var(--bx-brand)", paddingLeft: 12 }}>
                        <span className="bx-eyebrow">What it means for us</span>
                        <p style={{ margin: "4px 0 0", fontSize: 13, lineHeight: 1.6 }}>{item.impact}</p>
                      </section>
                    )}
                  </div>
                ) : (
                  <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 10 }}>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Sparkles size={13} />}
                      loading={busyWith === item.id}
                      onClick={() => analyse.mutate({ id: item.id })}
                    >
                      Explain this
                    </Button>
                    {requested.current.has(item.id) && busyWith !== item.id && (
                      <span style={{ fontSize: 11.5, color: "var(--bx-faint)" }}>Queued for a read…</span>
                    )}
                  </div>
                )}

                <div
                  style={{
                    marginTop: 12,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, color: "var(--bx-faint)" }}
                  >
                    <ExternalLink size={12} /> Read the original
                  </a>
                  {item.analysis && (
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<RefreshCw size={12} />}
                      onClick={() => analyse.mutate({ id: item.id, force: true })}
                    >
                      Re-read with today&apos;s context
                    </Button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
