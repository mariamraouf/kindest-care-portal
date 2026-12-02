import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { useGet } from "../lib/hooks";
import { useAuth } from "../lib/auth";
import { DocList, AddDocument } from "../components/DocumentsUI";
import { ErrorBox, PageHead, Tabs } from "../components/ui";
import type { Doc, DocType } from "../lib/types";

export function Documents() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") ?? "attention";
  const kind = params.get("kind") ?? "";
  const typeId = params.get("typeId") ?? "";
  const [adding, setAdding] = useState(false);
  const qs = new URLSearchParams({ ...(status !== "all" ? { status } : {}), ...(kind ? { kind } : {}), ...(typeId ? { typeId } : {}) }).toString();
  const docs = useGet<Doc[]>(["documents", qs], `/documents?${qs}`);
  const types = useGet<DocType[]>(["doc-types"], "/document-types");
  const setP = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p, { replace: true });
  };

  return (
    <div className="page">
      <PageHead
        title="Documents"
        sub="Every licence, certificate, consent and plan with an expiry date. Staff get reminded at 40 days, you're told at 14 days, and an expired required document stops them being scheduled."
        actions={can("documents.write") && <button className="btn primary" onClick={() => setAdding(true)}><Plus /> Add a document</button>}
      />
      <Tabs
        value={status}
        onChange={(v) => setP("status", v)}
        items={[
          { value: "attention", label: "Needs attention" },
          { value: "review", label: "To confirm" },
          { value: "EXPIRED", label: "Expired" },
          { value: "URGENT", label: "Urgent" },
          { value: "EXPIRING", label: "Expiring" },
          { value: "all", label: "All" },
        ]}
      />
      <div className="row wrap">
        <select id="f-kind" className="select" style={{ width: 170 }} value={kind} onChange={(e) => setP("kind", e.target.value)}>
          <option value="">Clients and staff</option>
          <option value="CLIENT">Clients only</option>
          <option value="STAFF">Staff only</option>
        </select>
        <select id="f-type" className="select" style={{ width: 260 }} value={typeId} onChange={(e) => setP("typeId", e.target.value)}>
          <option value="">Every document type</option>
          {types.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <span className="muted small">{docs.data?.length ?? 0} documents</span>
      </div>
      {docs.error && <ErrorBox error={docs.error} />}
      <section className="panel">
        <div className="list-row list-head" style={{ ["--cols" as string]: "minmax(0,1.4fr) minmax(0,1fr) 150px auto auto" }}>
          <span>Document</span><span>Belongs to</span><span>Time left</span><span>Status</span><span />
        </div>
        {docs.isLoading ? <div className="panel-empty">Loading…</div> : <DocList docs={docs.data ?? []} showOwner canEdit={can("documents.write")} />}
      </section>
      {adding && <AddDocument onClose={() => setAdding(false)} />}
    </div>
  );
}
