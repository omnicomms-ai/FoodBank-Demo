import type { DonorDetail, NewTouch, Overview, RankedDonor } from "../shared/types";
import type { Condition, CustomListInput } from "../shared/custom-lists";

export class SignedOut extends Error {}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: init?.body ? { "Content-Type": "application/json" } : undefined });
  if (res.status === 401 && path !== "/api/login") throw new SignedOut();
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error || `The request failed (${res.status}).`);
  return body;
}
const post = <T,>(path: string, body: unknown = {}) => call<T>(path, { method: "POST", body: JSON.stringify(body) });

export const api = {
  session: () => call<{ signedIn: boolean; source: string }>("/api/session"),
  login: (passcode: string) => post<{ signedIn: boolean }>("/api/login", { passcode }),
  logout: () => post("/api/logout"),
  overview: () => call<Overview>("/api/overview"),
  list: (id: string) =>
    call<{ id: string; name: string; rows: RankedDonor[]; conditions?: Condition[]; savedToOmniComms?: boolean; omniCommsCount?: number }>(`/api/lists/${id}`),
  donor: (id: string) => call<DonorDetail>(`/api/donors/${id}`),
  logTouch: (id: string, touch: NewTouch) => post(`/api/donors/${id}/touches`, touch),
  savePlan: (id: string, plan: { next_reach_out?: string; draft_text?: string; draft_status?: string }) =>
    post(`/api/donors/${id}/plan`, plan),
  draft: (id: string) => post<{ text: string; writtenBy: string }>(`/api/donors/${id}/draft`),
  approveDraft: (id: string, draft_text: string) => post(`/api/donors/${id}/draft/approve`, { draft_text }),
  enrich: (id: string) => post<{ enrichment: string; enriched_on: string }>(`/api/donors/${id}/enrich`),
  previewList: (conditions: Condition[]) => post<{ count: number }>("/api/custom-lists/preview", { conditions }),
  saveList: (input: CustomListInput) => post<{ id: string; savedToOmniComms: boolean }>("/api/custom-lists", input),
};
