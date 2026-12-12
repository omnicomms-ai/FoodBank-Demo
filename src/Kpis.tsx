// The three numbers at the top of the Donor Desk. Each tile is a headline number with one small
// supporting picture. Bars are one neutral ink (they show how much, not which); names sit beside
// every mark, so nothing is told by color alone. Hover a bar for its exact value.
import type { Kpis as KpiData } from "../shared/kpis";
import { shortDate, usd } from "../shared/rank";

// Written with Tailwind utilities, on the theme tokens in styles.css.
const TILE = "flex flex-col rounded-desk border border-rule bg-paper px-[18px] pt-4 pb-3.5";
const HEADING = "mb-1 text-[13px] font-semibold text-ink-soft";
const NUMBER = "text-[38px] font-bold leading-[1.1] tracking-tight tabular-nums";
const UNIT = "text-[13px] font-medium tracking-normal text-ink-soft";
const NOTE = "mt-auto pt-2.5 text-[12.5px] text-ink-soft";

export function Kpis({ kpis }: { kpis: KpiData }) {
  return (
    <section className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3 print:hidden" aria-label="This week at a glance">
      <Calls calls={kpis.calls} />
      <Hot hot={kpis.hot} />
      <Renewal renewal={kpis.renewal} />
    </section>
  );
}

function Calls({ calls }: { calls: KpiData["calls"] }) {
  const max = Math.max(1, ...calls.weeks.map((w) => w.touches));
  const anyTouches = calls.weeks.some((w) => w.touches > 0);
  return (
    <article className={TILE}>
      <h2 className={HEADING}>Calls</h2>
      <p className={NUMBER}>
        {calls.made}
        <span className={UNIT}> of {calls.planned} made this week</span>
      </p>
      {anyTouches ? (
        <>
          <div className="mt-3 flex h-[46px] items-end gap-0.5 border-b border-rule" role="img" aria-label={`Touches logged per week for the last ${calls.weeks.length} weeks: ${calls.weeks.map((w) => w.touches).join(", ")}`}>
            {calls.weeks.map((w) => (
              <span key={w.weekOf} className="group flex h-full flex-1 items-end" title={`Week of ${shortDate(w.weekOf)}: ${w.touches} touches, ${w.calls} of them calls`}>
                <i className="block w-full rounded-t bg-ink group-hover:bg-mcfb-red" style={{ height: `${Math.max(w.touches > 0 ? 6 : 0, (w.touches / max) * 100)}%` }} />
              </span>
            ))}
          </div>
          <p className={NOTE}>
            All touches logged per week, {shortDate(calls.weeks[0].weekOf)} to now. Most in a week: {max}.
          </p>
        </>
      ) : (
        <p className={NOTE}>No touches logged in the last {calls.weeks.length} weeks. They appear here as the team logs them.</p>
      )}
    </article>
  );
}

function Hot({ hot }: { hot: KpiData["hot"] }) {
  const max = Math.max(1, ...hot.byKind.map((k) => k.count));
  return (
    <article className={TILE}>
      <h2 className={HEADING}>
        <a className="underline underline-offset-2 hover:text-mcfb-red" href="#/list/hot">Hot donors</a>
      </h2>
      <p className={NUMBER}>
        {hot.count}
        <span className={UNIT}> need a contact now</span>
      </p>
      {hot.byKind.length > 0 ? (
        <ul className="mt-3 grid gap-[7px]">
          {hot.byKind.map((k) => (
            <li key={k.kind} className="group grid grid-cols-[11.5em_1fr_2em] items-center gap-2.5 text-[12.5px]" title={`${k.label}: ${k.count} donors`}>
              <span>{k.label}</span>
              <span className="h-2"><i className="block h-full min-w-[3px] rounded-r bg-ink group-hover:bg-mcfb-red" style={{ width: `${(k.count / max) * 100}%` }} /></span>
              <span className="text-right font-semibold tabular-nums">{k.count}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className={NOTE}>Nothing urgent right now.</p>
      )}
    </article>
  );
}

function Renewal({ renewal }: { renewal: KpiData["renewal"] }) {
  const share = renewal.lastYear ? Math.round((renewal.renewed / renewal.lastYear) * 100) : 0;
  return (
    <article className={TILE}>
      <h2 className={HEADING}>Last year's donors, back this year</h2>
      <p className={NUMBER}>
        {share}%
        <span className={UNIT}> {renewal.renewed} of {renewal.lastYear}</span>
      </p>
      <div className="mt-3.5 h-2.5 overflow-hidden rounded-full bg-rule-soft" role="img" aria-label={`${renewal.renewed} of ${renewal.lastYear} donors who gave last fiscal year have given this year`}
        title={`${renewal.renewed} have given this fiscal year, ${renewal.notYet} have not yet`}>
        <i className="block h-full rounded-l-full bg-ink" style={{ width: `${share}%` }} />
      </div>
      <p className={NOTE}>
        {renewal.notYet} have not given yet this fiscal year. Their most recent gifts add up to {usd(renewal.lastGiftsNotYet)}.
      </p>
    </article>
  );
}
