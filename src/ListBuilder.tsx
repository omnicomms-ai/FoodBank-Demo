// Build a list: a name and a few conditions on the donor record. Saved to OmniCommsAI as a
// dynamic list, so the same list can be used there.
import { useEffect, useState } from "react";
import { CONDITION_OPERATORS, LIST_FIELDS, OPERATOR_LABEL, type Condition, type ConditionOperator } from "../shared/custom-lists";
import { api } from "./api";

const blank = (): Condition => ({ field: "lifetime_giving", operator: "gt", value: "1000" });
const needsValue = (op: ConditionOperator) => op !== "is_null" && op !== "is_not_null";
/** Operators that make sense for a kind of field. */
const operatorsFor = (kind: string): ConditionOperator[] =>
  kind === "number" || kind === "date" ? ["gt", "lt", "eq", "neq", "is_null", "is_not_null"]
    : kind === "choice" ? ["eq", "neq", "is_null", "is_not_null"]
    : CONDITION_OPERATORS.filter((o) => o !== "gt" && o !== "lt");

export function ListBuilder({ onSaved, onCancel }: { onSaved: (id: string) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [conditions, setConditions] = useState<Condition[]>([blank()]);
  const [count, setCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // The count updates as the conditions change, so the list's size is known before it is saved.
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      api.previewList(conditions).then((r) => live && setCount(r.count)).catch(() => live && setCount(null));
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [conditions]);

  const change = (i: number, patch: Partial<Condition>) =>
    setConditions((all) => all.map((c, n) => (n === i ? { ...c, ...patch } : c)));

  return (
    <form
      className="list-builder"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          onSaved((await api.saveList({ name, conditions })).id);
        } catch (err) {
          setError(err instanceof Error ? err.message : "The list was not saved.");
          setBusy(false);
        }
      }}
    >
      <label className="list-name">
        List name
        <input type="text" value={name} placeholder="Businesses that gave over $1,000" onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="builder-lead">Donors who match all of these:</p>
      {conditions.map((c, i) => {
        const field = LIST_FIELDS.find((f) => f.key === c.field)!;
        return (
          <div className="condition" key={i}>
            <select aria-label="Field" value={c.field}
              onChange={(e) => {
                const next = LIST_FIELDS.find((f) => f.key === e.target.value)!;
                change(i, { field: next.key, operator: operatorsFor(next.kind)[0], value: next.choices?.[0] ?? "" });
              }}>
              {LIST_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
            </select>
            <select aria-label="Comparison" value={c.operator} onChange={(e) => change(i, { operator: e.target.value as ConditionOperator })}>
              {operatorsFor(field.kind).map((o) => <option key={o} value={o}>{OPERATOR_LABEL[o]}</option>)}
            </select>
            {needsValue(c.operator) && (field.choices ? (
              <select aria-label="Value" value={String(c.value ?? "")} onChange={(e) => change(i, { value: e.target.value })}>
                {field.choices.map((v) => <option key={v}>{v}</option>)}
              </select>
            ) : (
              <input aria-label="Value" type={field.kind === "number" ? "number" : field.kind === "date" ? "date" : "text"}
                value={String(c.value ?? "")} onChange={(e) => change(i, { value: e.target.value })} />
            ))}
            {conditions.length > 1 && (
              <button type="button" className="link" onClick={() => setConditions((all) => all.filter((_, n) => n !== i))}>Remove</button>
            )}
          </div>
        );
      })}
      <button type="button" className="link" onClick={() => setConditions((all) => [...all, blank()])}>Add a condition</button>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="submit" className="button primary" disabled={busy || !name.trim()}>{busy ? "Saving" : "Save list"}</button>
        <button type="button" className="button" onClick={onCancel}>Cancel</button>
        <span className="builder-count">{count === null ? "" : `${count} donors match`}</span>
      </div>
    </form>
  );
}
