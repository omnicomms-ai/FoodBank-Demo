import { useCallback, useEffect, useState } from "react";
import type { DonorDetail, Overview, RankedDonor } from "../shared/types";
import { shortDate, usd } from "../shared/rank";
import { api, SignedOut } from "./api";
import { Avatar, CallButton, TouchForm, Why, kindLabel, touchLine } from "./parts";
import { Kpis } from "./Kpis";
import { ListBuilder } from "./ListBuilder";
import { describe } from "../shared/custom-lists";
import { appealInsights, appealLabel } from "../shared/appeals";
import { isOrganization, lastReached, sampleProfile, scoreCard, suggestedNext, temperature } from "../shared/profile";
import { Channels, LevelBadge, MoneyMark, Sample, ScoreCard, Temperature, TouchIcon } from "./Profile";

type Route = { screen: "list"; listId: string } | { screen: "donor"; donorId: string };
const WEEK = "week";
const NEW_LIST = "__new__";
/** How often the list asks OmniCommsAI for changes. */
const POLL_MS = 30_000;

/**
 * FOR THE DEMO: the events the "Simulate new activity" button plays, one after another, onto
 * donors waiting just below this week's cut. Rows it adds are tagged "Simulated" and are gone on
 * reload. Real changes arrive through the poll above, with no button.
 */
const SIMULATED_EVENTS: Array<Pick<RankedDonor["reason"], "kind" | "text" | "score" | "action" | "ask">> = [
  { kind: "unthanked", text: "A $2,500 check was entered just now, their largest gift yet, not thanked", score: 96, action: "Call", ask: false },
  { kind: "unthanked", text: "Gave $1,000 online just now, not thanked yet", score: 99, action: "Call", ask: false },
  { kind: "card_failed", text: "Monthly gift card failed 2 minutes ago", score: 112, action: "Call", ask: false },
];

function readRoute(): Route {
  const [, kind, id] = location.hash.split("/");
  if (kind === "donor" && id) return { screen: "donor", donorId: id };
  return { screen: "list", listId: kind === "list" && id ? id : WEEK };
}

export function App() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [route, setRoute] = useState<Route>(readRoute);

  useEffect(() => {
    api.session().then((s) => setSignedIn(s.signedIn)).catch(() => setSignedIn(false));
    const onHash = () => setRoute(readRoute());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  const signOut = useCallback(() => setSignedIn(false), []);

  if (signedIn === null) return null;
  if (!signedIn) return <SignIn onDone={() => setSignedIn(true)} />;
  return (
    <div className="desk">
      <header className="masthead">
        <a className="wordmark" href="#/">
          <img src="/mcfb-logo.png" alt="Montgomery County Food Bank" />
          <span>Donor Desk</span>
        </a>
        <button className="link" onClick={() => api.logout().then(signOut)}>Sign out</button>
      </header>
      {route.screen === "donor" ? (
        <DonorScreen key={route.donorId} donorId={route.donorId} onSignedOut={signOut} />
      ) : (
        <ListScreen key={route.listId} listId={route.listId} onSignedOut={signOut} />
      )}
    </div>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState("");
  return (
    <main className="signin">
      <img src="/mcfb-logo.png" alt="Montgomery County Food Bank" />
      <h1>Donor Desk</h1>
      <p>Who to reach this week, and why. For the development team.</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try { await api.login(passcode); onDone(); } catch (err) { setError(err instanceof Error ? err.message : "Sign-in failed."); }
        }}
      >
        <label>
          Team passcode
          <input type="password" value={passcode} autoFocus onChange={(e) => setPasscode(e.target.value)} />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button primary" type="submit">Sign in</button>
      </form>
    </main>
  );
}

/** Load something, and hand back a way to load it again. */
function useLoaded<T>(load: () => Promise<T>, onSignedOut: () => void) {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState("");
  const reload = useCallback(() => {
    load().then(setValue).catch((err) => (err instanceof SignedOut ? onSignedOut() : setError(err.message)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(reload, [reload]);
  return { value, error, reload };
}

// ── Screen 1: the list ───────────────────────────────────────────────────────
function ListScreen({ listId, onSignedOut }: { listId: string; onSignedOut: () => void }) {
  const overview = useLoaded<Overview>(api.overview, onSignedOut);
  const list = useLoaded(async () => (listId === WEEK ? null : api.list(listId)), onSignedOut);
  const [open, setOpen] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [arrivals, setArrivals] = useState<RankedDonor[]>([]);
  const [checkedAt, setCheckedAt] = useState(Date.now());
  const [, setTick] = useState(0);

  // The list is live: it asks for changes on a timer, and shows when it last did.
  useEffect(() => {
    const poll = setInterval(() => { overview.reload(); list.reload(); setCheckedAt(Date.now()); }, POLL_MS);
    const clock = setInterval(() => setTick((n) => n + 1), 5_000);
    return () => { clearInterval(poll); clearInterval(clock); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const simulate = () => {
    const waiting = (overview.value?.standby ?? []).filter((r) => !arrivals.some((a) => a.donor.contactId === r.donor.contactId));
    SIMULATED_EVENTS.slice(0, waiting.length).forEach((event, i) => {
      setTimeout(() => setArrivals((now) => [{ ...waiting[i], reason: event, others: [waiting[i].reason, ...waiting[i].others], simulated: true }, ...now]), 700 + i * 1700);
    });
  };

  if (overview.error || list.error) return <main className="page"><p className="load-error" role="alert">{overview.error || list.error}</p></main>;
  if (!overview.value || (listId !== WEEK && !list.value)) return <main className="page"><p className="loading">Reading from OmniCommsAI</p></main>;

  const o = overview.value;
  const rows = listId === WEEK ? [...arrivals, ...o.week] : list.value!.rows;
  const seconds = Math.max(0, Math.round((Date.now() - checkedAt) / 1000));
  const title = listId === WEEK ? `${rows.length} donors to reach this week` : `${list.value!.name}: ${rows.length} donors`;
  const reload = () => { overview.reload(); list.reload(); };

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <p className="subhead">
            <span className="live"><i className="pulse" aria-hidden="true" />Live</span>
            Week of {shortDate(o.weekOf, true)}. Data from {o.source === "omnicommsai" ? "OmniCommsAI" : "the sample files, not OmniCommsAI"},
            checked {seconds < 5 ? "just now" : `${seconds}s ago`}.
          </p>
        </div>
        {listId === WEEK && (
          <button className="button simulate" onClick={simulate} disabled={o.standby.length === 0 || arrivals.length >= Math.min(o.standby.length, SIMULATED_EVENTS.length)}
            title="For the demo: plays three made-up events to show how the list changes as gifts and cards come in">
            Simulate new activity
          </button>
        )}
        <label className="switcher">
          <span className="visually-hidden">Choose a list</span>
          <select value={building ? NEW_LIST : listId}
            onChange={(e) => {
              if (e.target.value === NEW_LIST) { setBuilding(true); return; }
              setBuilding(false);
              location.hash = e.target.value === WEEK ? "#/" : `#/list/${e.target.value}`;
            }}>
            <option value={WEEK}>This week's list ({o.week.length})</option>
            <optgroup label="Standing lists">
              {o.lists.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.count})</option>)}
            </optgroup>
            <optgroup label="My lists">
              {o.customLists.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.count})</option>)}
              <option value={NEW_LIST}>New list</option>
            </optgroup>
          </select>
        </label>
      </div>

      {listId === WEEK && !building && <Kpis kpis={o.kpis} />}
      {building && (
        <ListBuilder
          onCancel={() => setBuilding(false)}
          onSaved={(id) => { setBuilding(false); overview.reload(); location.hash = `#/list/${id}`; }}
        />
      )}
      {list.value?.conditions && (
        <p className="list-rule">
          {describe(list.value.conditions)}.{" "}
          {list.value.savedToOmniComms
            ? `Saved in OmniCommsAI as a dynamic list${list.value.omniCommsCount !== undefined ? `, which counts ${list.value.omniCommsCount} contacts` : ""}.`
            : "Not saved in OmniCommsAI: this list lasts only until the server restarts."}
        </p>
      )}

      {rows.length === 0 ? (
        <p className="empty">Nobody is on this list right now. Choose another list above.</p>
      ) : (
        <div className="rows" role="table" aria-label={title}>
          <div className="row row-head" role="row">
            <span role="columnheader">Donor</span>
            <span role="columnheader">Why now</span>
            <span role="columnheader">Do</span>
            <span role="columnheader">Owner</span>
          </div>
          {rows.map((row) => {
            const id = row.donor.data.donor_id;
            const isOpen = open === id;
            return (
              <div key={id} className={`row-group${isOpen ? " is-open" : ""}${row.simulated ? " is-arriving" : ""}`}>
                <button className="row" role="row" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : id)}>
                  <span className="who" role="cell">
                    <Avatar donor={row.donor} />
                    <span>
                      <span className="name">
                        {row.donor.name}
                        <Temperature value={temperature(row, o.today)} />
                        {row.simulated && <span className="just-in"><i className="pulse" aria-hidden="true" />Just now</span>}
                      </span>
                      <span className="meta">{id}, {row.donor.data.constituent_type}</span>
                      <span className="badges"><LevelBadge donor={row.donor} />{row.simulated && <Sample>Simulated</Sample>}</span>
                    </span>
                  </span>
                  <span role="cell"><Why reason={row.reason} /></span>
                  <span role="cell"><span className="do">{row.reason.action}</span></span>
                  <span className="owner" role="cell">{row.owner}</span>
                </button>
                {isOpen && <RowDetail row={row} onChanged={reload} />}
              </div>
            );
          })}
        </div>
      )}

      <div className="page-foot">
        <button className="button" onClick={() => exportCsv(rows, listId)}>Export CSV</button>
        <button className="button" onClick={() => print()}>Print</button>
        <span className="foot-note">The export lists donor IDs, not names. Look each one up in Raiser's Edge.</span>
      </div>
    </main>
  );
}

/** What unfolds under a row: enough to act, and a way to go deeper. */
function RowDetail({ row, onChanged }: { row: RankedDonor; onChanged: () => void }) {
  const [logging, setLogging] = useState(false);
  const d = row.donor.data;
  return (
    <div className="row-detail">
      <dl className="facts">
        <div><dt>Giving since 2024</dt><dd><MoneyMark donor={row.donor} />{usd(d.lifetime_giving)} over {d.gift_count ?? 0} gifts</dd></div>
        <div><dt>Last touch</dt><dd>{touchLine(row.lastTouch)}</dd></div>
        <div><dt>Next reach-out</dt><dd>{row.nextReachOut ? shortDate(row.nextReachOut, true) : "Not set"}</dd></div>
      </dl>
      {(row.recentTouches?.length ?? 0) > 0 && (
        <div className="recent">
          <h3>
            Recent touches
            {row.sampleTouches && <span className="sample-flag">Sample data, for layout only</span>}
          </h3>
          <ol>
            {row.recentTouches!.map((t) => (
              <li key={t.touch_id}>
                <span className="recent-date">{shortDate(t.date, true)}</span>
                <span className="recent-what"><TouchIcon type={t.contact_type} />{t.contact_type}</span>
                <span className="recent-outcome">{t.outcome}{t.note ? `. ${t.note}` : ""}</span>
                <span className="recent-by">{t.staff_role}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {row.others.length > 0 && <p className="also">Also: {row.others.map((r) => r.text).join("; ")}</p>}
      {d.do_not_solicit === "yes" && <p className="caution">Do not solicit. Thank this donor; do not ask for a gift.</p>}
      {logging ? (
        <TouchForm
          defaultType={row.reason.action === "Card" ? "Thank-you card" : "Phone call"}
          defaultRole={row.owner}
          onCancel={() => setLogging(false)}
          onSave={async (touch) => { await api.logTouch(d.donor_id, touch); setLogging(false); onChanged(); }}
        />
      ) : (
        <div className="actions">
          <button className="button primary" onClick={() => setLogging(true)}>Log a touch</button>
          <a className="button" href={`#/donor/${d.donor_id}`}>Open donor record</a>
          <CallButton />
        </div>
      )}
    </div>
  );
}

function exportCsv(rows: RankedDonor[], listId: string) {
  const cell = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [
    ["donor_id", "type", "why_now", "do", "owner", "last_touch", "next_reach_out", "do_not_solicit"].join(","),
    ...rows.map((r) =>
      [r.donor.data.donor_id, r.donor.data.constituent_type, r.reason.text, r.reason.action, r.owner,
        r.lastTouch ? touchLine(r.lastTouch) : "", r.nextReachOut ?? "", r.donor.data.do_not_solicit ?? "no"].map(cell).join(","),
    ),
  ];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\n") + "\n"], { type: "text/csv" }));
  a.download = `donor-desk-${listId}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ── Screen 2: one donor ──────────────────────────────────────────────────────
function DonorScreen({ donorId, onSignedOut }: { donorId: string; onSignedOut: () => void }) {
  const { value, error, reload } = useLoaded<DonorDetail>(() => api.donor(donorId), onSignedOut);
  const [tab, setTab] = useState<"giving" | "touches">("giving");
  const [logging, setLogging] = useState(false);
  const [showAllGifts, setShowAllGifts] = useState(false);
  const [writing, setWriting] = useState(false);
  const [draftNote, setDraftNote] = useState("");

  /** Ask the AI Teammate for a draft. It is saved on the donor for a person to review; nothing is sent. */
  const writeDraft = async () => {
    setWriting(true);
    try {
      const reply = await api.draft(donorId);
      setDraftNote(reply.writtenBy === "AI Teammate" ? "Written by your AI Teammate from the donor's ID and totals." : "No AI Teammate answered, so this is the standard wording.");
      reload();
    } catch (err) {
      setDraftNote(err instanceof Error ? err.message : "The draft was not written.");
    }
    setWriting(false);
  };

  if (error) return <main className="page"><p className="load-error" role="alert">{error}</p><a href="#/">Back to the list</a></main>;
  if (!value) return <main className="page"><p className="loading">Reading from OmniCommsAI</p></main>;

  const { donor, reasons, gifts, touches, stewardship } = value;
  const d = donor.data;
  const top = reasons[0];
  const profile = sampleProfile(donor);
  const card = scoreCard(donor, reasons, value.today, profile);
  const reached = lastReached(touches, value.today);
  const next = suggestedNext(donor, top, profile, stewardship?.next_reach_out);
  const pattern = appealInsights(gifts, value.appeals, value.today);
  const heat = temperature({ donor, reason: top ?? { kind: "listed", text: "", score: 0, action: "Card", ask: false }, lastTouch: touches[0] }, value.today);
  const shownGifts = showAllGifts ? gifts : gifts.slice(0, 8);

  return (
    <main className="page">
      <a className="back" href="#/">Back to the list</a>
      <section className="donor-head">
        <Avatar donor={donor} size="large" />
        <div className="donor-title">
          <h1>{donor.name}<Temperature value={heat} /></h1>
          <p className="meta">{d.donor_id}, {d.constituent_type}, ZIP {d.zip}. Owner: {value.owner}</p>
          <ul className="tags">
            <li><LevelBadge donor={donor} /></li>
            {reasons.map((r) => <li key={r.kind} className={`tag kind-${r.kind}`}>{kindLabel(r.kind)}</li>)}
            {value.doNotSolicit && <li className="tag tag-caution">Do not solicit</li>}
            {d.monthly_status === "Active" && <li className="tag">Gives monthly</li>}
            {d.giving_society_fy26 && <li className="tag">{d.giving_society_fy26} society</li>}
          </ul>
        </div>
        <div className="actions">
          <button className="button primary" onClick={() => setLogging(true)}>Log a touch</button>
          <CallButton />
        </div>
      </section>

      {logging && (
        <TouchForm
          defaultType={top?.action === "Card" ? "Thank-you card" : "Phone call"}
          defaultRole={value.owner}
          onCancel={() => setLogging(false)}
          onSave={async (touch) => { await api.logTouch(d.donor_id, touch); setLogging(false); setTab("touches"); reload(); }}
        />
      )}

      <section className="glance" aria-label="At a glance">
        <article>
          <h2>Last reached{value.sampleTouches && <Sample>Sample data</Sample>}</h2>
          <p className="glance-big">{reached.headline}</p>
          <p className="quiet">{reached.detail}</p>
        </article>
        <article>
          <h2>Why reach out now</h2>
          {top ? <Why reason={top} /> : <p className="quiet">Nothing calls for a contact right now.</p>}
          {reasons.slice(1, 2).map((r) => <Why key={r.kind} reason={r} />)}
          <button className="button primary draft-button" disabled={writing} onClick={writeDraft}>
            {writing ? "Writing the draft" : stewardship?.draft_text ? "Write a new draft" : "Draft from your AI Teammate"}
          </button>
          {draftNote && !stewardship?.draft_text && <p className="quiet">{draftNote}</p>}
        </article>
        <article>
          <h2>Suggested next touch</h2>
          <p className="glance-big">{next.headline}</p>
          <p className="quiet">{next.detail}</p>
        </article>
        <article>
          <h2>How to reach them<Sample>Handles are samples</Sample></h2>
          <Channels donor={donor} profile={profile} />
        </article>
      </section>

      {pattern.length > 0 && (
        <section className="pattern" aria-label="Where their gifts come from">
          <h2>Where their gifts come from</h2>
          <ul>{pattern.map((line) => <li key={line}>{line}</li>)}</ul>
        </section>
      )}

      {stewardship?.draft_text && (
        <section className="draft-panel">
          <Draft donorId={d.donor_id} text={stewardship.draft_text} status={stewardship.draft_status ?? ""} note={draftNote} onChanged={reload} onApproved={() => setTab("touches")} />
        </section>
      )}

      <div className="donor-body">
        <section>
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === "giving"} onClick={() => setTab("giving")}>Giving ({gifts.length})</button>
            <button role="tab" aria-selected={tab === "touches"} onClick={() => setTab("touches")}>Touches ({touches.length})</button>
          </div>

          {tab === "giving" && (
            <>
              <dl className="facts facts-wide">
                <div><dt>Since 2024</dt><dd><MoneyMark donor={donor} />{usd(d.lifetime_giving)} over {d.gift_count ?? 0} gifts</dd></div>
                <div><dt>Largest gift</dt><dd>{usd(d.largest_gift)}</dd></div>
                <div><dt>Gave in</dt><dd>{[["FY25", d.gave_fy25], ["FY26", d.gave_fy26], ["FY27", d.gave_fy27]].filter(([, v]) => v === "yes").map(([y]) => y).join(", ") || "No fiscal year yet"}</dd></div>
                {d.monthly_status && <div><dt>Monthly giving</dt><dd>{d.monthly_status}, {usd(d.monthly_amount)}</dd></div>}
                {(d.volunteer_hours_12mo ?? 0) > 0 && <div><dt>Volunteer hours</dt><dd>{d.volunteer_hours_12mo} in 12 months</dd></div>}
              </dl>
              <table className="ledger">
                <thead><tr><th>Date</th><th className="num">Amount</th><th>How</th><th>Appeal</th><th>Thanked</th></tr></thead>
                <tbody>
                  {shownGifts.map((g) => (
                    <tr key={g.gift_id}>
                      <td>{shortDate(g.gift_date, true)}</td>
                      <td className="num">{g.amount ? usd(g.amount) : "In kind"}</td>
                      <td>{g.payment_method}</td>
                      <td>
                        {appealLabel(g.appeal_code, value.appeals).name}
                        <span className="appeal-via">{[appealLabel(g.appeal_code, value.appeals).channel, g.appeal_code].filter(Boolean).join(", ")}</span>
                      </td>
                      <td>{g.acknowledged === "yes" ? shortDate(g.acknowledged_on) : <span className="owed">Not yet</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {gifts.length > 8 && !showAllGifts && <button className="link" onClick={() => setShowAllGifts(true)}>Show all {gifts.length} gifts</button>}
            </>
          )}

          {tab === "touches" && (
            touches.length === 0 ? <p className="empty">No contact on record. Log the first one above.</p> : (
              <table className="ledger">
                {value.sampleTouches && <caption><Sample>Sample data, for layout only</Sample></caption>}
                <thead><tr><th>Date</th><th>What</th><th>Outcome</th><th>By</th><th>Logged in</th></tr></thead>
                <tbody>
                  {touches.map((t) => (
                    <tr key={t.touch_id}>
                      <td>{shortDate(t.date, true)}</td>
                      <td className="touch-cell"><TouchIcon type={t.contact_type} />{t.contact_type}</td>
                      <td>{t.outcome}{t.note ? `. ${t.note}` : ""}</td>
                      <td>{t.staff_role}</td>
                      <td>{t.logged_in}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}
        </section>

        <aside className="rail">
          <section>
            <h2>Score card</h2>
            <ScoreCard card={card} />
          </section>
          <section>
            <h2>Who this is<Sample /></h2>
            <p className="who-headline">{profile.headline}</p>
            <ul className="who-history">{profile.history.map((h) => <li key={h}>{h}</li>)}</ul>
            <p className="quiet">
              {isOrganization(donor) ? profile.netWorthBand : `Estimated net worth ${profile.netWorthBand}`}. Invented for the demo; enrichment replaces it.
            </p>
          </section>
          <NextReachOut donorId={d.donor_id} value={stewardship?.next_reach_out ?? ""} onSaved={reload} />
          <Enrichment donorId={d.donor_id} notes={stewardship?.enrichment ?? ""} on={stewardship?.enriched_on ?? ""} onChanged={reload} />
        </aside>
      </div>
    </main>
  );
}

function NextReachOut({ donorId, value, onSaved }: { donorId: string; value: string; onSaved: () => void }) {
  const [date, setDate] = useState(value);
  const [saved, setSaved] = useState(false);
  return (
    <section>
      <h2>Next reach-out</h2>
      <div className="inline-form">
        <input type="date" aria-label="Next reach-out date" value={date} onChange={(e) => { setDate(e.target.value); setSaved(false); }} />
        <button className="button" disabled={date === value}
          onClick={async () => { await api.savePlan(donorId, { next_reach_out: date }); setSaved(true); onSaved(); }}>
          Save date
        </button>
      </div>
      {saved && <p className="quiet">Saved. A date in a later week keeps this donor off the list until then.</p>}
    </section>
  );
}

/** Public facts the AI Teammate gathered, kept with the date. A person reads them before using them. */
function Enrichment({ donorId, notes, on, onChanged }: { donorId: string; notes: string; on: string; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <section>
      <h2>Enrichment</h2>
      {notes ? (
        <>
          <p className="enrichment">{notes}</p>
          <p className="quiet">Gathered {shortDate(on, true)} by your AI Teammate from public sources. Check before relying on it.</p>
        </>
      ) : (
        <p className="quiet">Nothing gathered yet. Donors on this week's list are enriched each weekday morning.</p>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="button" disabled={busy}
        onClick={async () => {
          setBusy(true); setError("");
          try { await api.enrich(donorId); onChanged(); } catch (err) { setError(err instanceof Error ? err.message : "Enrichment did not run."); }
          setBusy(false);
        }}>
        {busy ? "Researching" : notes ? "Refresh" : "Enrich now"}
      </button>
    </section>
  );
}

/** A message the AI Teammate drafted. Nothing is sent from here: a person reviews it and uses it. */
function Draft({ donorId, text, status, note: startNote = "", onChanged, onApproved }: { donorId: string; text: string; status: string; note?: string; onChanged: () => void; onApproved?: () => void }) {
  const [draft, setDraft] = useState(text);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState(startNote);
  useEffect(() => setNote(startNote), [startNote]);
  useEffect(() => setDraft(text), [text]);

  const write = async () => {
    setBusy("Writing");
    try {
      const reply = await api.draft(donorId);
      setDraft(reply.text);
      setNote(reply.writtenBy === "AI Teammate" ? "Written by your AI Teammate from the donor's ID and totals." : "No AI Teammate answered, so this is the standard wording.");
      onChanged();
    } catch (err) { setNote(err instanceof Error ? err.message : "The draft was not written."); }
    setBusy("");
  };

  return (
    <section>
      <h2>Draft from your AI Teammate</h2>
      {draft ? (
        <>
          <textarea value={draft} rows={8} aria-label="Draft message" onChange={(e) => setDraft(e.target.value)} />
          <p className={status === "Approved" ? "saved-note" : "quiet"}>{status === "Approved" ? "Approved by a person." : "Needs your review. Nothing is sent from here."} {note}</p>
          <div className="actions">
            <button className="button primary" disabled={!!busy || (status === "Approved" && draft === text)}
              onClick={async () => {
                setBusy("Saving");
                try {
                  await api.approveDraft(donorId, draft);
                  setNote("Saved. The approved draft is on this donor's record and logged as a touch.");
                  onApproved?.();
                } catch (err) { setNote(err instanceof Error ? err.message : "The draft was not saved."); }
                setBusy("");
                onChanged();
              }}>
              {busy === "Saving" ? "Saving" : status === "Approved" && draft === text ? "Approved" : "Approve draft"}
            </button>
            <button className="button" disabled={!!busy} onClick={write}>{busy === "Writing" ? "Writing" : "Write again"}</button>
          </div>
        </>
      ) : (
        <>
          <p className="quiet">No draft yet. {note}</p>
          <button className="button" disabled={!!busy} onClick={write}>{busy ? "Writing" : "Write a draft"}</button>
        </>
      )}
    </section>
  );
}
