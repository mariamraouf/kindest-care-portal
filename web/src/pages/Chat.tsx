import { useEffect, useRef, useState } from "react";
import { Hash, Lock, Plus, Send } from "lucide-react";
import { api, useAction, useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { Field, Modal } from "../components/ui";
import { fmtDateTime, initials } from "../lib/format";
import type { Person } from "../lib/types";

type Channel = { id: string; name: string; topic: string | null; isPrivate: boolean; unread: number; members: number };
type Message = { id: string; body: string; createdAt: string; author: { id: string; name: string } };

export function Chat() {
  const { can } = useAuth();
  const channels = useGet<Channel[]>(["channels"], "/chat/channels", { refetchInterval: 15_000 });
  const [active, setActive] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const current = channels.data?.find((c) => c.id === active) ?? channels.data?.[0];
  return (
    <div className="chat">
      <aside className="chat-list">
        <div className="row between" style={{ padding: "0 8px 8px" }}>
          <span className="nav-section" style={{ padding: 0 }}>Channels</span>
          {can("tasks.all") && <button className="btn ghost icon sm" aria-label="New channel" onClick={() => setCreating(true)}><Plus /></button>}
        </div>
        {channels.data?.map((c) => (
          <button key={c.id} className={`nav-link ${current?.id === c.id ? "active" : ""}`} style={{ width: "100%", border: 0, background: current?.id === c.id ? undefined : "none", cursor: "pointer", font: "inherit" }} onClick={() => setActive(c.id)}>
            {c.isPrivate ? <Lock /> : <Hash />}
            <span style={{ fontWeight: c.unread ? 650 : 500 }}>{c.name}</span>
            {!!c.unread && <span className="nav-count">{c.unread}</span>}
          </button>
        ))}
      </aside>
      {current ? <Room channel={current} /> : <div className="panel-empty">No channels yet.</div>}
      {creating && <NewChannel onClose={() => setCreating(false)} />}
    </div>
  );
}

function Room({ channel }: { channel: Channel }) {
  const { me } = useAuth();
  const msgs = useGet<Message[]>(["messages", channel.id], `/chat/channels/${channel.id}/messages`, { refetchInterval: 4000 });
  const [text, setText] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const send = useAction(() => api.post(`/chat/channels/${channel.id}/messages`, { body: text }), { invalidate: [["messages", channel.id]], onSuccess: () => setText("") });
  const count = msgs.data?.length ?? 0;
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
    void api.post(`/chat/channels/${channel.id}/read`);
  }, [count, channel.id]);
  return (
    <section className="chat-main">
      <div className="chat-head">
        <h2 className="row" style={{ gap: 6 }}>{channel.isPrivate ? <Lock size={15} /> : <Hash size={15} />}{channel.name}</h2>
        {channel.topic && <div className="small muted">{channel.topic}</div>}
      </div>
      <div className="chat-msgs">
        {msgs.data?.length === 0 && <p className="muted">No messages yet. Say hello.</p>}
        {msgs.data?.map((m) => (
          <div key={m.id} className="msg">
            <span className="avatar">{initials(m.author.name)}</span>
            <div>
              <div className="row" style={{ gap: 8 }}><b>{m.author.id === me?.user.id ? "You" : m.author.name}</b><span className="small muted">{fmtDateTime(m.createdAt)}</span></div>
              <div className="msg-body">{m.body}</div>
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="chat-compose" onSubmit={(e) => { e.preventDefault(); if (text.trim()) send.mutate(); }}>
        <textarea
          id="chat-input"
          className="textarea"
          style={{ minHeight: 40, height: 40 }}
          placeholder={`Message #${channel.name}. Use client codes, not full names.`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (text.trim()) send.mutate(); } }}
        />
        <button className="btn primary" type="submit" disabled={!text.trim()} aria-label="Send"><Send /></button>
      </form>
    </section>
  );
}

function NewChannel({ onClose }: { onClose: () => void }) {
  const people = useGet<Person[]>(["people"], "/people/assignable");
  const [f, setF] = useState({ name: "", topic: "", isPrivate: false, memberIds: [] as string[] });
  const save = useAction(() => api.post("/chat/channels", f), { invalidate: [["channels"]], success: "Channel created", onSuccess: onClose });
  return (
    <Modal title="New channel" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={f.name.trim().length < 2} onClick={() => save.mutate()}>Create</button></>}>
      <Field label="Name"><input id="ch-name" className="input" placeholder="e.g. gulf-blvd-home" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="What it's for"><input id="ch-topic" className="input" value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })} /></Field>
      <label className="check"><input type="checkbox" checked={f.isPrivate} onChange={(e) => setF({ ...f, isPrivate: e.target.checked })} /> Private: only the people below can see it</label>
      {f.isPrivate && (
        <div className="stack tight">
          {people.data?.map((p) => (
            <label key={p.id} className="check"><input type="checkbox" checked={f.memberIds.includes(p.id)} onChange={(e) => setF({ ...f, memberIds: e.target.checked ? [...f.memberIds, p.id] : f.memberIds.filter((x) => x !== p.id) })} /> {p.name}</label>
          ))}
        </div>
      )}
    </Modal>
  );
}
