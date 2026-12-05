"use client";

import { useEffect, useMemo, useState } from "react";
import { createSupabaseBrowserClient } from "../../lib/supabase-browser";
import { downloadAgentReport, type ReportSource } from "../../lib/reports/report-text";
import { ReportCopyActions } from "../components/agent-report-actions";
import "../career-intelligence/styles.css";
import "./reports.css";

type Summary = {
  id: string; owner_name: string; source: ReportSource; title: string;
  shared_coach_id: string | null; created_at: string;
};
const pageSize = 20;

export default function ReportsPage() {
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [mode, setMode] = useState<"mine" | "shared">("mine");
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<Summary[]>([]);
  const [open, setOpen] = useState<{ summary: Summary; body: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingReport, setLoadingReport] = useState(false);
  const [viewReady, setViewReady] = useState(false);
  const [signedIn, setSignedIn] = useState(true);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("view") === "shared") setMode("shared");
    setViewReady(true);
  }, []);

  useEffect(() => {
    if (!viewReady) return;
    let current = true;
    async function load() {
      setLoading(true);
      setMessage("");
      setOpen(null);
      setRows([]);
      const { data: auth } = await supabase.auth.getUser();
      if (!current) return;
      if (!auth.user) { setSignedIn(false); setLoading(false); return; }
      setSignedIn(true);
      const query = supabase.from("saved_agent_reports")
        .select("id,owner_name,source,title,shared_coach_id,created_at")
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(page * pageSize, (page + 1) * pageSize);
      const { data, error } = await (mode === "mine" ? query.eq("owner_id", auth.user.id) : query.neq("owner_id", auth.user.id));
      if (!current) return;
      if (error) setMessage("Reports could not be loaded. Refresh and try again.");
      else setRows(data as Summary[]);
      setLoading(false);
    }
    void load();
    return () => { current = false; };
  }, [mode, page, supabase, viewReady]);

  async function openReport(summary: Summary) {
    setLoadingReport(true);
    setOpen(null);
    setMessage("");
    const { data, error } = await supabase.from("saved_agent_reports")
      .select("body,shared_coach_id").eq("id", summary.id).maybeSingle();
    if (error || !data) setMessage("This report is no longer available to your account.");
    else setOpen({ summary: { ...summary, shared_coach_id: data.shared_coach_id }, body: data.body });
    setLoadingReport(false);
  }

  return <main className="ci-page reports-page">
    <section className="reports-hero">
      <div className="ci-container reports-hero-inner">
        <a className="reports-back-link" href="/agents">← AI agents</a>
        <p className="reports-eyebrow">CAREERDEV GLOBAL · CAREER INTELLIGENCE</p>
        <h1>Reports</h1>
        <p className="reports-intro">Access your saved career intelligence reports and reports shared with you by your coach.</p>
        <div className="reports-hero-accent" aria-hidden="true"><span>CAREER</span><span>INSIGHTS</span><span>·</span><span>PROGRESS</span></div>
      </div>
    </section>
    <section className="reports-content">
      <div className="ci-container">
        {!signedIn ? <div className="reports-panel"><p><a href="/account">Sign in to see your reports</a></p></div> : <>
          <div className="reports-toolbar">
            <div><p className="reports-section-kicker">YOUR REPORT LIBRARY</p><h2>Career reports</h2></div>
            <div className="reports-tabs" aria-label="Report views">
              <button type="button" className={mode === "mine" ? "is-active" : ""} disabled={loadingReport} aria-pressed={mode === "mine"} onClick={() => { setPage(0); setMode("mine"); }}>My reports</button>
              <button type="button" className={mode === "shared" ? "is-active" : ""} disabled={loadingReport} aria-pressed={mode === "shared"} onClick={() => { setPage(0); setMode("shared"); }}>Shared with me</button>
            </div>
          </div>
          {loading ? <div className="reports-panel"><p role="status">Loading reports…</p></div> : !rows.length && !message ? <div className="reports-panel reports-empty"><span aria-hidden="true">▤</span><h3>{mode === "mine" ? "No saved reports yet" : "No shared reports yet"}</h3><p>{mode === "mine" ? "Reports you save from an AI agent will appear here." : "Reports shared with your coach account will appear here."}</p></div> : (
            <ul className="reports-list">{rows.slice(0, pageSize).map(row => <li key={row.id}>
              <button type="button" className="reports-item-button" disabled={loadingReport} onClick={() => void openReport(row)}>
                <span className="reports-item-icon" aria-hidden="true">▤</span><span className="reports-item-copy"><strong>{row.title}</strong>{mode === "shared" && <small>Shared by {row.owner_name}</small>}</span><span className="reports-item-arrow" aria-hidden="true">→</span>
              </button>
            </li>)}</ul>
          )}
          {(page > 0 || rows.length > pageSize) && <div className="reports-pagination">
            <button type="button" disabled={page === 0 || loading || loadingReport} onClick={() => setPage(page - 1)}>Previous</button>
            <button type="button" disabled={rows.length <= pageSize || loading || loadingReport} onClick={() => setPage(page + 1)}>Next</button>
          </div>}
          {message && <p className="reports-message" role="status">{message}</p>}
          {open && <article className="reports-panel reports-open">
            <div className="reports-open-heading"><p className="reports-section-kicker">{mode === "shared" ? "SHARED CAREER REPORT" : "SAVED CAREER REPORT"}</p><h2>{open.summary.title}</h2></div>
            <div className="reports-body">{open.body}</div>
            {mode === "mine" ? <ReportCopyActions key={open.summary.id} report={{ source: open.summary.source, title: open.summary.title, body: open.body }} savedCopy={{ id: open.summary.id, shared_coach_id: open.summary.shared_coach_id }} /> :
              <button type="button" className="reports-download" onClick={() => downloadAgentReport(open.summary.title, open.body)}>Download report</button>}
          </article>}
        </>}
      </div>
    </section>
  </main>;
}
