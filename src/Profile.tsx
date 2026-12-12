// The pieces that make a donor readable at a glance: temperature, level, touch icons, channels,
// the score card, and the answers at the top of the donor record.
import type { ReactNode } from "react";
import {
  FaCalendarDay, FaCommentSms, FaCreditCard, FaDollarSign, FaEnvelope, FaEnvelopeOpenText, FaFacebook, FaFire,
  FaGlobe, FaHandshake, FaIcicles, FaInstagram, FaLinkedin, FaPhone, FaSackDollar, FaWarehouse, FaXTwitter,
} from "react-icons/fa6";
import { donorLevel, type Platform, type SampleProfile, type ScoreCard as ScoreCardData } from "../shared/profile";
import type { Donor } from "../shared/types";

/** A marker that the value beside it is invented for the demo. */
export const Sample = ({ children = "Sample" }: { children?: ReactNode }) => <span className="sample-flag">{children}</span>;

/** A flame for a donor who needs outreach now; icicles for one gone cold. */
export function Temperature({ value }: { value: "hot" | "cold" | null }) {
  if (value === "hot") return <span className="temp temp-hot" title="Needs outreach now"><FaFire aria-hidden="true" /><span className="visually-hidden">Needs outreach now</span></span>;
  if (value === "cold") return <span className="temp temp-cold" title="Gone cold: gave long ago, no recent contact"><FaIcicles aria-hidden="true" /><span className="visually-hidden">Gone cold</span></span>;
  return null;
}

/** The donor's level as a badge, with a dollar sign or a sack of gold for the larger ones. */
export function LevelBadge({ donor }: { donor: Donor }) {
  const level = donorLevel(donor);
  return (
    <span className={`level level-${level.size}`}>
      {level.size === 2 ? <FaSackDollar aria-hidden="true" /> : level.size === 1 ? <FaDollarSign aria-hidden="true" /> : null}
      {level.name}
    </span>
  );
}

/** The mark beside a giving total: nothing for most, a dollar sign or a sack for large donors. */
export function MoneyMark({ donor }: { donor: Donor }) {
  const size = donorLevel(donor).size;
  if (size === 0) return null;
  return <span className={`money money-${size}`} title={donorLevel(donor).name}>{size === 2 ? <FaSackDollar aria-hidden="true" /> : <FaDollarSign aria-hidden="true" />}</span>;
}

const TOUCH_ICON: Array<[RegExp, string, ReactNode]> = [
  [/failed-card/i, "card", <FaCreditCard key="i" />],
  [/phone|call/i, "phone", <FaPhone key="i" />],
  [/text|sms/i, "sms", <FaCommentSms key="i" />],
  [/email/i, "email", <FaEnvelope key="i" />],
  [/card/i, "note", <FaEnvelopeOpenText key="i" />],
  [/meeting/i, "meeting", <FaHandshake key="i" />],
  [/tour/i, "tour", <FaWarehouse key="i" />],
  [/event/i, "event", <FaCalendarDay key="i" />],
];
/** The icon for a kind of touch, each kind in its own color. The kind is always named beside it. */
export function TouchIcon({ type }: { type?: string }) {
  const hit = TOUCH_ICON.find(([pattern]) => pattern.test(type ?? ""));
  return <span className={`touch-icon touch-${hit?.[1] ?? "other"}`} aria-hidden="true">{hit?.[2] ?? <FaHandshake />}</span>;
}

const PLATFORM: Record<Platform, { name: string; icon: ReactNode }> = {
  linkedin: { name: "LinkedIn", icon: <FaLinkedin /> },
  facebook: { name: "Facebook", icon: <FaFacebook /> },
  instagram: { name: "Instagram", icon: <FaInstagram /> },
  x: { name: "X", icon: <FaXTwitter /> },
  website: { name: "Website", icon: <FaGlobe /> },
};

/** How to reach this donor: what the export says is on file, then the linked platforms. */
export function Channels({ donor, profile }: { donor: Donor; profile: SampleProfile }) {
  const phone = donor.data.has_phone === "yes";
  const email = donor.data.has_email === "yes";
  return (
    <ul className="channels">
      <li className={phone ? "" : "is-off"}><span className="channel-icon touch-phone"><FaPhone aria-hidden="true" /></span>Phone <em>{phone ? "on file in Raiser's Edge" : "none on file"}</em></li>
      <li className={phone ? "" : "is-off"}><span className="channel-icon touch-sms"><FaCommentSms aria-hidden="true" /></span>Text <em>{phone ? "same number" : "none on file"}</em></li>
      <li className={email ? "" : "is-off"}><span className="channel-icon touch-email"><FaEnvelope aria-hidden="true" /></span>Email <em>{email ? "on file in Raiser's Edge" : "none on file"}</em></li>
      {profile.socials.map((s) => (
        <li key={s.platform}>
          <span className={`channel-icon platform-${s.platform}`} aria-hidden="true">{PLATFORM[s.platform].icon}</span>
          {PLATFORM[s.platform].name} <em>{s.handle}</em>
        </li>
      ))}
    </ul>
  );
}

/** The rubric behind the priority: each line's points, what earned them, and the total. */
export function ScoreCard({ card }: { card: ScoreCardData }) {
  return (
    <div className="scorecard">
      <p className="score-total">
        <strong>{card.total}</strong>
        <span>out of 100</span>
        <em className={`verdict verdict-${card.total >= 60 ? "now" : card.total >= 40 ? "week" : "warm"}`}>{card.verdict}</em>
      </p>
      <ul>
        {card.lines.map((line) => (
          <li key={line.label} title={`${line.label}: ${line.points} of ${line.max}`}>
            <span className="score-label">{line.label}{line.sample && <Sample />}</span>
            <span className="score-points">{line.points}<i>/{line.max}</i></span>
            <span className="score-track"><i style={{ width: `${(line.points / line.max) * 100}%` }} /></span>
            <span className="score-detail">{line.detail}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
