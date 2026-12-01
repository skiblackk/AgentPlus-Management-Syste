import { lazy, Suspense, useEffect, useState } from "react";
import { useLocation } from "wouter";
import { ArrowUpRight, Loader2, Plus, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import type { BoardData } from "@/components/WorkBoard";

const WorkBoard = lazy(() => import("@/components/WorkBoard"));
import { Empty, Loading, PageHeader } from "../ui";

export default function WorkLog() {
  const [, navigate] = useLocation();
  const home = trpc.work.home.useQuery();
  const markRead = trpc.work.markInboxRead.useMutation({ onSuccess: () => void home.refetch(), onError: error => toast.error(error.message) });
  const [selectedBoardId, setSelectedBoardId] = useState<number | null>(null);
  const session = trpc.business.session.useQuery();

  useEffect(() => {
    if (!home.data) return;
    setSelectedBoardId(current => current && home.data.boards.some(board => board.id === current) ? current : home.data.activeBoardId);
  }, [home.data?.activeBoardId, home.data?.boards]);

  const board = trpc.work.board.useQuery({ boardId: selectedBoardId || 0 }, { enabled: Boolean(selectedBoardId) });

  if (home.isLoading) return <Loading label="Preparing your delivery studio" />;
  if (home.error) return <Empty title="Work log unavailable" description={home.error.message} />;
  if (!home.data) return <Loading />;
  const selected = home.data.boards.find(item => item.id === selectedBoardId);

  return (
    <>
      <PageHeader
        eyebrow="STUDIO / DELIVERY"
        title="Client work, on the record."
        description="What has already been done and what still needs doing — one shared record the team reads before touching a client's project."
        actions={<a href="/dashboard" className="bx-btn bx-btn-outline">Executive overview <ArrowUpRight size={14} /></a>}
      />
      <section className="bx-worklog-intro">
        <div><span className="bx-worklog-orbit"><Sparkles size={18} /></span><div><b>Progress log + next steps.</b><small>Log finished client work and what changed, so nobody repeats it. Keep the project's outstanding work in the same place.</small></div></div>
        <div className="bx-worklog-board-switcher"><label htmlFor="worklog-board">ACTIVE BOARD</label><select id="worklog-board" value={selectedBoardId ?? ""} onChange={event => setSelectedBoardId(Number(event.target.value))}>{home.data.boards.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
      </section>
      {selectedBoardId && board.data ? (
        <Suspense fallback={<div className="bx-board-loading"><Loader2 size={18} className="bx-spin" /> Loading the delivery studio…</div>}>
          <WorkBoard
            data={board.data as BoardData}
            inbox={home.data.inbox}
            unreadCount={home.data.unreadCount}
            hasOwnerIdentity={Boolean(home.data.ownerIdentity)}
            onManagePeople={session.data?.permissions.team ? () => navigate("/team") : undefined}
            onBoardCreated={id => { setSelectedBoardId(id); void home.refetch(); }}
            onMarkRead={id => markRead.mutate({ notificationId: id })}
          />
        </Suspense>
      ) : selectedBoardId && board.isLoading ? (
        <div className="bx-board-loading"><Loader2 size={18} className="bx-spin" /> Setting up {selected?.name || "your board"}…</div>
      ) : (
        <Empty title="Your studio is ready" description="Create your first delivery board and give your work a home." action={<button className="bx-btn bx-btn-primary" onClick={() => navigate("/work?new=1")}><Plus size={14} /> Create a board</button>} />
      )}
    </>
  );
}
