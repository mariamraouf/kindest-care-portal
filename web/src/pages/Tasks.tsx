import { useState } from "react";
import { Link } from "react-router-dom";
import { Plus, ArrowUpRight } from "lucide-react";
import { api, useAction, useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { ConfirmButton, ErrorBox, Field, Modal, PageHead, StatusPill } from "../components/ui";
import { fmtShort } from "../lib/format";
import { TASK_TAGS, type Person, type Task } from "../lib/types";

const COLS: { status: Task["status"]; label: string }[] = [
  { status: "TODO", label: "To do" },
  { status: "IN_PROGRESS", label: "In progress" },
  { status: "DONE", label: "Done" },
];

export function Tasks() {
  const { can, me } = useAuth();
  const all = can("tasks.all");
  const [tag, setTag] = useState("");
  const [who, setWho] = useState("");
  const qs = new URLSearchParams({ ...(tag ? { tag } : {}), ...(who === "me" ? { mine: "1" } : who ? { assigneeId: who } : {}) }).toString();
  const q = useGet<Task[]>(["tasks", qs], `/tasks?${qs}`);
  const people = useGet<Person[]>(["people"], all ? "/people/assignable" : null);
  const [editing, setEditing] = useState<Task | "new" | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const move = useAction((v: { id: string; status: Task["status"] }) => api.patch(`/tasks/${v.id}`, { status: v.status }), { invalidate: [["tasks"], ["dashboard"]] });
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="page wide">
      <PageHead
        title={all ? "Tasks" : "My tasks"}
        sub="Reminders and follow-ups land here automatically. Drag a card to move it."
        actions={<button className="btn primary" onClick={() => setEditing("new")}><Plus /> Add a task</button>}
      />
      <div className="row wrap">
        <select id="t-tag" className="select" style={{ width: 170 }} value={tag} onChange={(e) => setTag(e.target.value)}>
          <option value="">Every area</option>
          {TASK_TAGS.map((t) => <option key={t}>{t}</option>)}
        </select>
        {all && (
          <select id="t-who" className="select" style={{ width: 200 }} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Everyone</option>
            <option value="me">Just me</option>
            {people.data?.filter((p) => p.id !== me?.user.id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
      </div>
      {q.error && <ErrorBox error={q.error} />}
      <div className="board">
        {COLS.map((col) => {
          const items = (q.data ?? []).filter((t) => t.status === col.status);
          return (
            <div
              key={col.status}
              className={`col ${over === col.status ? "drop" : ""}`}
              onDragOver={(e) => { e.preventDefault(); setOver(col.status); }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData("text/plain"); if (id) move.mutate({ id, status: col.status }); }}
            >
              <div className="col-head"><span>{col.label}</span><span className="muted small">{items.length}</span></div>
              {items.map((t) => (
                <div
                  key={t.id}
                  className="card"
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData("text/plain", t.id)}
                  onClick={() => setEditing(t)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && setEditing(t)}
                >
                  <div className="title" style={{ textDecoration: t.status === "DONE" ? "line-through" : undefined, color: t.status === "DONE" ? "var(--muted)" : undefined }}>{t.title}</div>
                  <div className="meta">
                    {t.tag && <span className="tag">{t.tag}</span>}
                    {t.priority !== "NORMAL" && <StatusPill status={t.priority} />}
                    {t.dueDate && <span style={{ color: t.status !== "DONE" && t.dueDate < today ? "var(--crit)" : undefined }}>Due {fmtShort(t.dueDate)}</span>}
                    <span style={{ marginLeft: "auto" }}>{t.assignee?.name ?? "Unassigned"}</span>
                  </div>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      {editing && <TaskForm task={editing === "new" ? null : editing} people={people.data ?? []} canAssign={all} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TaskForm({ task, people, canAssign, onClose }: { task: Task | null; people: Person[]; canAssign: boolean; onClose: () => void }) {
  const [f, setF] = useState({
    title: task?.title ?? "", description: task?.description ?? "", status: task?.status ?? "TODO", priority: task?.priority ?? "NORMAL",
    dueDate: task?.dueDate ?? "", assigneeId: task?.assigneeId ?? "", tag: task?.tag ?? "",
  });
  const body = { ...f, dueDate: f.dueDate || null, assigneeId: f.assigneeId || null, tag: f.tag || null, description: f.description || null };
  const save = useAction(() => (task ? api.patch(`/tasks/${task.id}`, body) : api.post("/tasks", body)), { invalidate: [["tasks"], ["dashboard"]], success: task ? "Saved" : "Task added", onSuccess: onClose });
  const del = useAction(() => api.del(`/tasks/${task!.id}`), { invalidate: [["tasks"], ["dashboard"]], success: "Task deleted", onSuccess: onClose });
  return (
    <Modal
      title={task ? "Task" : "Add a task"}
      onClose={onClose}
      footer={<>{task && canAssign && <ConfirmButton label="Delete" confirmLabel="Delete task" danger className="btn danger" onConfirm={() => del.mutate()} />}<div className="grow" /><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!f.title.trim()} onClick={() => save.mutate()}>Save</button></>}
    >
      {task?.link && <Link to={task.link} onClick={onClose} className="btn sm" style={{ justifySelf: "start" }}><ArrowUpRight /> Open what this is about</Link>}
      <Field label="Task"><input id="tk-title" className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} autoFocus={!task} /></Field>
      <Field label="Details"><textarea id="tk-desc" className="textarea" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <div className="form-grid">
        <Field label="Status">
          <select id="tk-status" className="select" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Task["status"] })}>
            {COLS.map((c) => <option key={c.status} value={c.status}>{c.label}</option>)}
          </select>
        </Field>
        <Field label="Priority">
          <select id="tk-pri" className="select" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as Task["priority"] })}>
            <option value="LOW">Low</option><option value="NORMAL">Normal</option><option value="HIGH">High</option><option value="URGENT">Urgent</option>
          </select>
        </Field>
        <Field label="Due date"><input id="tk-due" className="input" type="date" value={f.dueDate} onChange={(e) => setF({ ...f, dueDate: e.target.value })} /></Field>
        <Field label="Area">
          <select id="tk-tag" className="select" value={f.tag} onChange={(e) => setF({ ...f, tag: e.target.value })}>
            <option value="">None</option>
            {TASK_TAGS.map((t) => <option key={t}>{t}</option>)}
          </select>
        </Field>
        {canAssign && (
          <Field label="Assigned to" full>
            <select id="tk-who" className="select" value={f.assigneeId} onChange={(e) => setF({ ...f, assigneeId: e.target.value })}>
              <option value="">Unassigned</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
        )}
      </div>
    </Modal>
  );
}
