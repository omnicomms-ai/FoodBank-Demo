// Small pieces shared by the list and the donor screen.
import { useState } from "react";
import type { Donor, NewTouch, Reason, ReasonKind } from "../shared/types";
import { shortDate } from "../shared/rank";
import { KIND_LABEL } from "../shared/kpis";

const ORGANIZATION_TYPES = new Set(["Business", "Foundation", "Faith or civic group"]);
const TONES = ["spruce", "wheat", "beet", "leaf", "slate"];
/**
 * Stand-in faces. The export has no photos, so people are given one of seven illustrated avatars,
 * chosen from the donor ID so the same donor always gets the same one. They are not the donors.
 * A photo on the OmniCommsAI contact takes their place.
 */
const STAND_IN_AVATARS = ["atlas", "chief-of-staff", "customer-service", "executive-assistant", "loan-originator", "omni", "sales-rep"];

/** A face for the row: the contact's photo when OmniCommsAI has one, otherwise initials. */
export function Avatar({ donor, size = "row" }: { donor: Donor; size?: "row" | "large" }) {
  const organization = ORGANIZATION_TYPES.has(donor.data.constituent_type ?? "");
  const initials = donor.name
    .replace(/&.*/, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
  const seed = [...donor.data.donor_id].reduce((n, ch) => (Math.imul(n, 31) + ch.charCodeAt(0)) >>> 0, 7);
  const tone = TONES[seed % TONES.length];
  const photo = donor.avatarUrl ?? (organization ? null : `/avatars/${STAND_IN_AVATARS[seed % STAND_IN_AVATARS.length]}-avatar.png`);
  if (photo) {
    return <img className={`avatar avatar-${size}`} src={photo} alt="" />;
  }
  return (
    <span className={`avatar avatar-${size} tone-${tone}`} aria-hidden="true">
      {organization ? (
        <svg viewBox="0 0 24 24" width="55%" height="55%" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M4 21V5.5L12 3v18M12 9.5l8 2V21M2.5 21h19M7.5 8.5v0M7.5 12.5v0M7.5 16.5v0M16 14.5v0M16 17.5v0" strokeLinecap="round" />
        </svg>
      ) : (
        initials
      )}
    </span>
  );
}

export const kindLabel = (kind: ReasonKind) => KIND_LABEL[kind];

/** The reason a donor is on the list. The bar's color says what kind of reason it is. */
export function Why({ reason }: { reason: Reason }) {
  return <p className={`why kind-${reason.kind}`}>{reason.text}</p>;
}

const TOUCH_TYPES = ["Phone call", "Text message", "Thank-you card", "Email", "Meeting", "Warehouse tour", "Failed-card follow-up", "Event conversation"];
const OUTCOMES = ["Good conversation", "Left voicemail", "No answer", "Sent", "Updated card", "Will give at year end", "Asked for a tour"];
const ROLES = ["Donor Relations", "Development Coordinator", "Development Director"];

/** Record a contact with the donor. A person fills this in; it is stored in OmniCommsAI, never in Raiser's Edge. */
export function TouchForm({
  defaultType,
  defaultRole,
  onSave,
  onCancel,
}: {
  defaultType: string;
  defaultRole: string;
  onSave: (touch: NewTouch) => Promise<void>;
  onCancel: () => void;
}) {
  const [touch, setTouch] = useState<NewTouch>({
    contact_type: TOUCH_TYPES.includes(defaultType) ? defaultType : "Phone call",
    outcome: "Good conversation",
    staff_role: ROLES.includes(defaultRole) ? defaultRole : ROLES[0],
    note: "",
    next_reach_out: "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<NewTouch>) => setTouch((t) => ({ ...t, ...patch }));

  return (
    <form
      className="touch-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await onSave({ ...touch, next_reach_out: touch.next_reach_out || undefined, note: touch.note || undefined });
        } catch (err) {
          setError(err instanceof Error ? err.message : "The touch was not saved.");
          setBusy(false);
        }
      }}
    >
      <label>
        What you did
        <select value={touch.contact_type} onChange={(e) => set({ contact_type: e.target.value })}>
          {TOUCH_TYPES.map((t) => <option key={t}>{t}</option>)}
        </select>
      </label>
      <label>
        How it went
        <select value={touch.outcome} onChange={(e) => set({ outcome: e.target.value })}>
          {OUTCOMES.map((o) => <option key={o}>{o}</option>)}
        </select>
      </label>
      <label>
        Your role
        <select value={touch.staff_role} onChange={(e) => set({ staff_role: e.target.value })}>
          {ROLES.map((r) => <option key={r}>{r}</option>)}
        </select>
      </label>
      <label>
        Reach out again on
        <input type="date" value={touch.next_reach_out} onChange={(e) => set({ next_reach_out: e.target.value })} />
      </label>
      <label className="wide">
        Note
        <input type="text" value={touch.note} placeholder="Anything the next person should know" onChange={(e) => set({ note: e.target.value })} />
      </label>
      {error && <p className="form-error wide" role="alert">{error}</p>}
      <div className="form-actions wide">
        <button type="submit" className="button primary" disabled={busy}>{busy ? "Saving" : "Save touch"}</button>
        <button type="button" className="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export const touchLine = (t?: { date?: string; contact_type?: string; outcome?: string }) =>
  t ? `${shortDate(t.date, true)}: ${t.contact_type ?? "Contact"}, ${(t.outcome ?? "").toLowerCase()}` : "No contact on record";

/** The call button, present and switched off until the phone system is connected. */
export function CallButton() {
  return (
    <button type="button" className="button" disabled title="Calling from here arrives once the phone system is connected">
      Call, coming soon
    </button>
  );
}
