import { useCallback, useEffect, useState } from "react";
import { BottomSheet, buzz, useToast } from "./ui";


type FundKind = "fixed" | "free" | "purpose";
export interface Fund {
  id: number;
  name: string;
  kind: FundKind;
  place: string;
  note: string;
  balanceCents: number;
  spentOnSave: boolean;
  archived: boolean;
  updatedAt: string;
}
interface FundMove {
  id: number;
  deltaCents: number;
  balanceAfter: number;
  reason: string;
  note: string;
  date: string;
  byWho: "me" | "ai" | "auto";
}
interface FundsData {
  funds: Fund[];
  kinds: Record<FundKind, { label: string; icon: string; hint: string }>;
  totals: { total: number; fixed: number; free: number; purpose: number };
  sweep: { toId: number | null; fromId: number | null; since: string | null };
  sweeps: { month: string; cents: number }[];
  thisMonth: { inCents: number; outCents: number; net: number };
}
interface Repeat {
  id: number;
  kind: "out" | "in" | "save";
  amountCents: number;
  note: string;
  category: string;
  bookId: number | null;
  fundId: number | null;
  toFundId: number | null;
  every: "day" | "week" | "month";
  onDay: number;
  startDate: string;
  endDate: string | null;
  active: boolean;
  byWho: "me" | "ai";
  next: string | null;
}
interface BookLite {
  id: number;
  name: string;
  icon: string;
  archived: boolean;
}
type Cats = Record<"out" | "in", { name: string; icon: string }[]>;

const KIND_ORDER: FundKind[] = ["free", "fixed", "purpose"];
const REASON: Record<string, string> = { set: "改了数", entry: "记账", move: "挪", spend: "从里面花", repeat: "固定收支", sweep: "月底结余" };
const WEEK = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];

const pad = (n: number) => String(n).padStart(2, "0");
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const yuan = (cents: number) => (cents / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const toCents = (s: string) => Math.round(Number(s) * 100);
const md = (ymd: string) => `${Number(ymd.slice(5, 7))} 月 ${Number(ymd.slice(8, 10))} 日`;

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init?.body ? { ...init, headers: { "Content-Type": "application/json" } } : init);
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "出错了");
  return data as T;
}

export async function loadFunds(): Promise<FundsData> {
  return api<FundsData>("/api/ledger/funds");
}

/* =============================== 手头资金 =============================== */

interface FundDraft {
  id?: number;
  name: string;
  kind: FundKind;
  place: string;
  note: string;
  balance: string;
  wasBalance: string;
  spentOnSave: boolean;
  sweepHere: boolean;
}

export function FundsTab({ ai }: { ai: string }) {
  const toast = useToast();
  const [data, setData] = useState<FundsData | null>(null);
  const [draft, setDraft] = useState<FundDraft | null>(null);
  const [moves, setMoves] = useState<FundMove[]>([]);
  const [moveSheet, setMoveSheet] = useState<{ fromId: number | null; toId: number | null; amount: string; note: string } | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await loadFunds());
    } catch (e) {
      toast((e as Error).message);
    }
  }, [toast]);
  useEffect(() => void load(), [load]);

  const open = (f?: Fund) => {
    buzz();
    setMoves([]);
    if (!f) return setDraft({ name: "", kind: "free", place: "", note: "", balance: "", wasBalance: "", spentOnSave: false, sweepHere: false });
    setDraft({
      id: f.id,
      name: f.name,
      kind: f.kind,
      place: f.place,
      note: f.note,
      balance: String(f.balanceCents / 100),
      wasBalance: String(f.balanceCents / 100),
      spentOnSave: f.spentOnSave,
      sweepHere: data?.sweep.toId === f.id,
    });
    api<{ moves: FundMove[] }>(`/api/ledger/funds/${f.id}/moves`)
      .then((r) => setMoves(r.moves))
      .catch(() => {});
  };

  const save = async () => {
    if (!draft || !data) return;
    const body = JSON.stringify({
      name: draft.name,
      kind: draft.kind,
      place: draft.place,
      note: draft.note,
      spentOnSave: draft.spentOnSave,
      balanceCents: draft.balance === draft.wasBalance && draft.id ? undefined : draft.balance === "" ? (draft.id ? undefined : 0) : toCents(draft.balance),
      archived: false,
    });
    try {
      const f = draft.id
        ? await api<Fund>(`/api/ledger/funds/${draft.id}`, { method: "PUT", body })
        : await api<Fund>("/api/ledger/funds", { method: "POST", body });
      const was = data.sweep.toId === f.id;
      if (draft.sweepHere !== was) {
        await api("/api/ledger/sweep", {
          method: "PUT",
          body: JSON.stringify(draft.sweepHere ? { toId: f.id, fromId: data.sweep.fromId === f.id ? null : data.sweep.fromId } : { toId: null }),
        });
      }
      buzz();
      setDraft(null);
      void load();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const archive = async (on: boolean) => {
    if (!draft?.id) return;
    try {
      await api(`/api/ledger/funds/${draft.id}`, { method: "PUT", body: JSON.stringify({ archived: on }) });
      setDraft(null);
      void load();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const remove = async () => {
    if (!draft?.id || !window.confirm(`删掉「${draft.name}」？它的变动记录一起删掉，记过的账留着。`)) return;
    try {
      await api(`/api/ledger/funds/${draft.id}`, { method: "DELETE" });
      setDraft(null);
      void load();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const doMove = async () => {
    if (!moveSheet) return;
    try {
      const r = await api<FundsData>("/api/ledger/funds/move", {
        method: "POST",
        body: JSON.stringify({ fromId: moveSheet.fromId, toId: moveSheet.toId, amountCents: toCents(moveSheet.amount), note: moveSheet.note }),
      });
      buzz();
      setData(r);
      setMoveSheet(null);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const setSweepFrom = async (fromId: number | null) => {
    if (!data?.sweep.toId) return;
    try {
      setData(await api<FundsData>("/api/ledger/sweep", { method: "PUT", body: JSON.stringify({ toId: data.sweep.toId, fromId }) }));
    } catch (e) {
      toast((e as Error).message);
    }
  };

  if (!data) return <p className="ledger-hint">正在翻…</p>;
  const live = data.funds.filter((f) => !f.archived);
  const archived = data.funds.filter((f) => f.archived);
  const sweepTo = live.find((f) => f.id === data.sweep.toId);
  const lastSweep = data.sweeps[0];

  return (
    <>
      <section className="ui-card ledger-sum">
        <span className="ui-eyebrow">手头资金一共</span>
        <strong className="ledger-big">¥{yuan(data.totals.total)}</strong>
        <div className="ledger-sub">
          <span>能自由支配 ¥{yuan(data.totals.free)}</span>
          <span>固定 ¥{yuan(data.totals.fixed)}</span>
          {data.totals.purpose !== 0 && <span>专用 ¥{yuan(data.totals.purpose)}</span>}
        </div>
        <button className="ui-btn ledger-add press" onClick={() => open()}>
          ＋ 加一处
        </button>
        {live.length > 0 && (
          <button className="ui-btn ghost ledger-add press" onClick={() => (buzz(), setMoveSheet({ fromId: null, toId: null, amount: "", note: "" }))}>
            挪一笔
          </button>
        )}
      </section>

      {live.length === 0 && (
        <p className="ui-hint ledger-empty">
          还没记。点「加一处」，或者直接跟 {ai} 说「固定存款 6000 是房租不能动，支付宝里能花的有 1200」。
        </p>
      )}

      {KIND_ORDER.map((k) => {
        const list = live.filter((f) => f.kind === k);
        if (!list.length) return null;
        return (
          <div key={k}>
            <div className="ui-sec">
              {data.kinds[k].icon} {data.kinds[k].label} · ¥{yuan(list.reduce((s, f) => s + f.balanceCents, 0))}
            </div>
            <div className="ui-list-card">
              {list.map((f) => (
                <button key={f.id} className="ledger-row press" onClick={() => open(f)}>
                  <span className="ic">{data.kinds[f.kind].icon}</span>
                  <span className="grow">
                    <span className="t">
                      {f.name}
                      {data.sweep.toId === f.id && <em className="ledger-his">月底结余进这里</em>}
                    </span>
                    <span className="q">{[f.place, f.note, f.spentOnSave ? "存进去就算花销" : ""].filter(Boolean).join(" · ") || " "}</span>
                  </span>
                  <span className={`amt ${f.balanceCents < 0 ? "" : "in"}`}>{yuan(f.balanceCents)}</span>
                </button>
              ))}
            </div>
          </div>
        );
      })}

      <div className="ui-sec">月底结余</div>
      <div className="ui-card ledger-sweep">
        {sweepTo ? (
          <>
            <p>
              每月 1 号把上个月全部账本的「收入 − 支出」划进 <b>{sweepTo.name}</b>，是负的就不划。
            </p>
            {live.length > 1 && (
              <div className="ui-field">
                <span>结余是从哪处挪出来的（可以不选，就只往「{sweepTo.name}」里加）</span>
                <div className="ui-chips">
                  <button type="button" className={`ui-choice ${!data.sweep.fromId ? "on" : ""}`} onClick={() => void setSweepFrom(null)}>
                    不选
                  </button>
                  {live
                    .filter((f) => f.id !== sweepTo.id)
                    .map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className={`ui-choice ${data.sweep.fromId === f.id ? "on" : ""}`}
                        onClick={() => void setSweepFrom(f.id)}
                      >
                        {f.name}
                      </button>
                    ))}
                </div>
              </div>
            )}
          </>
        ) : (
          <p>还没开。点开一处手头资金，勾上「月底结余划进这里」。</p>
        )}
        <small>
          这个月到现在：收入 ¥{yuan(data.thisMonth.inCents)} · 支出 ¥{yuan(data.thisMonth.outCents)} · 结余 ¥{yuan(data.thisMonth.net)}
          {lastSweep && ` · 上次 ${lastSweep.month} ${lastSweep.cents > 0 ? `划了 ¥${yuan(lastSweep.cents)}` : "没有结余"}`}
        </small>
      </div>

      {archived.length > 0 && (
        <>
          <button className="ui-link ledger-more-link" onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? "收起" : `收起来的 ${archived.length} 处`}
          </button>
          {showArchived && (
            <div className="ui-list-card">
              {archived.map((f) => (
                <button key={f.id} className="ledger-row press" onClick={() => open(f)}>
                  <span className="ic">{data.kinds[f.kind].icon}</span>
                  <span className="grow">
                    <span className="t">{f.name}</span>
                    <span className="q">{f.place || " "}</span>
                  </span>
                  <span className="amt">{yuan(f.balanceCents)}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      <BottomSheet open={!!draft} onClose={() => setDraft(null)} title={draft?.id ? "这一处" : "加一处手头资金"} tall>
        {draft && (
          <div className="ui-form">
            <label className="ui-field">
              <span>叫什么</span>
              <input value={draft.name} maxLength={20} placeholder="比如：固定存款、零花钱、宠物基金" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            </label>
            <div className="ui-field">
              <span>哪一类</span>
              <div className="ui-chips">
                {KIND_ORDER.map((k) => (
                  <button key={k} type="button" className={`ui-choice ${draft.kind === k ? "on" : ""}`} onClick={() => setDraft({ ...draft, kind: k })}>
                    {data.kinds[k].icon} {data.kinds[k].label}
                  </button>
                ))}
              </div>
              <small>{data.kinds[draft.kind].hint}</small>
            </div>
            <label className="ui-field ledger-amount">
              <span>现在有多少（元）</span>
              <input type="number" inputMode="decimal" step="0.01" placeholder="0.00" value={draft.balance} onChange={(e) => setDraft({ ...draft, balance: e.target.value })} />
            </label>
            <label className="ui-field">
              <span>放在哪</span>
              <input value={draft.place} maxLength={20} placeholder="支付宝、微信、银行卡、现金……" onChange={(e) => setDraft({ ...draft, place: e.target.value })} />
            </label>
            <label className="ui-field">
              <span>备注</span>
              <input value={draft.note} maxLength={100} placeholder="比如：房租，不能动" onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
            </label>
            <label className="ui-toggle-row">
              <span>
                存进去就算花销
                <small>像宠物基金：存进去时记一笔支出，之后从里面花只扣它，不再另记</small>
              </span>
              <input type="checkbox" checked={draft.spentOnSave} onChange={(e) => setDraft({ ...draft, spentOnSave: e.target.checked })} />
            </label>
            <label className="ui-toggle-row">
              <span>
                月底结余划进这里
                <small>每月 1 号把上个月剩下的（全部账本收入减支出）自动加进来，只能选一处</small>
              </span>
              <input type="checkbox" checked={draft.sweepHere} onChange={(e) => setDraft({ ...draft, sweepHere: e.target.checked })} />
            </label>
            {moves.length > 0 && (
              <div className="ui-field">
                <span>最近怎么变的</span>
                <div className="ui-list-card">
                  {moves.map((m) => (
                    <div key={m.id} className="ledger-row">
                      <span className="grow">
                        <span className="t">{m.note || REASON[m.reason] || m.reason}</span>
                        <span className="q">
                          {[md(m.date), REASON[m.reason], m.byWho === "ai" ? `${ai}记的` : m.byWho === "auto" ? "自动" : ""].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span className={`amt ${m.deltaCents >= 0 ? "in" : "out"}`}>
                        {m.deltaCents >= 0 ? "+" : ""}
                        {yuan(m.deltaCents)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        <div className="ui-sheet-actions">
          {draft?.id != null &&
            (data.funds.find((f) => f.id === draft.id)?.archived ? (
              <>
                <button className="ui-btn ghost danger" onClick={() => void remove()}>
                  删掉
                </button>
                <button className="ui-btn ghost" onClick={() => void archive(false)}>
                  拿回来
                </button>
              </>
            ) : (
              <button className="ui-btn ghost" onClick={() => void archive(true)}>
                收起来
              </button>
            ))}
          <button className="ui-btn" onClick={() => void save()} disabled={!draft?.name.trim()}>
            存好
          </button>
        </div>
      </BottomSheet>

      <BottomSheet open={!!moveSheet} onClose={() => setMoveSheet(null)} title="挪一笔">
        {moveSheet && (
          <div className="ui-form">
            <FundChips label="从哪挪出来" funds={live} value={moveSheet.fromId} none="外面进来的" onChange={(id) => setMoveSheet({ ...moveSheet, fromId: id })} />
            <FundChips label="挪到哪" funds={live} value={moveSheet.toId} none="拿出去了" onChange={(id) => setMoveSheet({ ...moveSheet, toId: id })} />
            <label className="ui-field ledger-amount">
              <span>多少（元）</span>
              <input type="number" inputMode="decimal" min={0} step="0.01" placeholder="0.00" value={moveSheet.amount} onChange={(e) => setMoveSheet({ ...moveSheet, amount: e.target.value })} />
            </label>
            <label className="ui-field">
              <span>为什么（可以不填）</span>
              <input value={moveSheet.note} maxLength={100} onChange={(e) => setMoveSheet({ ...moveSheet, note: e.target.value })} />
            </label>
          </div>
        )}
        <div className="ui-sheet-actions">
          <button
            className="ui-btn"
            onClick={() => void doMove()}
            disabled={!moveSheet || !(Number(moveSheet.amount) > 0) || (!moveSheet.fromId && !moveSheet.toId) || moveSheet.fromId === moveSheet.toId}
          >
            挪
          </button>
        </div>
      </BottomSheet>
    </>
  );
}

export function FundChips({
  label,
  funds,
  value,
  none,
  onChange,
}: {
  label: string;
  funds: Fund[];
  value: number | null;
  none: string;
  onChange: (id: number | null) => void;
}) {
  return (
    <div className="ui-field">
      <span>{label}</span>
      <div className="ui-chips">
        <button type="button" className={`ui-choice ${!value ? "on" : ""}`} onClick={() => onChange(null)}>
          {none}
        </button>
        {funds.map((f) => (
          <button key={f.id} type="button" className={`ui-choice ${value === f.id ? "on" : ""}`} onClick={() => onChange(f.id)}>
            {f.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/* =============================== 固定收支 =============================== */

interface RepeatDraft {
  id?: number;
  kind: Repeat["kind"];
  amount: string;
  note: string;
  category: string;
  bookId: number | null;
  fundId: number | null;
  toFundId: number | null;
  every: Repeat["every"];
  onDay: number;
  startDate: string;
  active: boolean;
}

const everyText = (r: { every: Repeat["every"]; onDay: number }) =>
  r.every === "day" ? "每天" : r.every === "week" ? `每${WEEK[r.onDay]}` : `每月 ${r.onDay} 号`;

export function RepeatsTab({ ai, books, cats }: { ai: string; books: BookLite[]; cats: Cats }) {
  const toast = useToast();
  const [list, setList] = useState<Repeat[] | null>(null);
  const [funds, setFunds] = useState<Fund[]>([]);
  const [draft, setDraft] = useState<RepeatDraft | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, f] = await Promise.all([api<{ repeats: Repeat[] }>("/api/ledger/repeats"), loadFunds()]);
      setList(r.repeats);
      setFunds(f.funds.filter((x) => !x.archived));
    } catch (e) {
      toast((e as Error).message);
    }
  }, [toast]);
  useEffect(() => void load(), [load]);

  const fundName = (id: number | null) => funds.find((f) => f.id === id)?.name ?? "";
  const bookName = (id: number | null) => books.find((b) => b.id === id)?.name ?? "";

  const open = (r?: Repeat) => {
    buzz();
    setDraft(
      r
        ? { ...r, amount: String(r.amountCents / 100) }
        : {
            kind: "out",
            amount: "",
            note: "",
            category: "",
            bookId: books[0]?.id ?? null,
            fundId: null,
            toFundId: null,
            every: "month",
            onDay: 1,
            startDate: today(),
            active: true,
          }
    );
  };

  const save = async () => {
    if (!draft) return;
    const body = JSON.stringify({ ...draft, amountCents: toCents(draft.amount) });
    try {
      const r = draft.id
        ? await api<{ ran: string[] }>(`/api/ledger/repeats/${draft.id}`, { method: "PUT", body })
        : await api<{ ran: string[] }>("/api/ledger/repeats", { method: "POST", body });
      buzz();
      if (r.ran.length) toast(`今天到日子的已经记上了：${r.ran.length} 笔`);
      setDraft(null);
      void load();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const remove = async () => {
    if (!draft?.id || !window.confirm("删掉这条固定收支？已经自动记过的账留着。")) return;
    try {
      await api(`/api/ledger/repeats/${draft.id}`, { method: "DELETE" });
      setDraft(null);
      void load();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  if (!list) return <p className="ledger-hint">正在翻…</p>;
  const to = draft ? funds.find((f) => f.id === draft.toFundId) : undefined;
  const needCat = draft && (draft.kind !== "save" || to?.spentOnSave);
  const catKind = draft?.kind === "in" ? "in" : "out";

  return (
    <>
      <section className="ui-card ledger-sum">
        <span className="ui-eyebrow">固定收支</span>
        <p className="ledger-hint">房租、会员、工资、每周存一点……到日子自动记上。错过的日子会补上，同一天只记一次。</p>
        <button className="ui-btn ledger-add press" onClick={() => open()}>
          ＋ 加一条
        </button>
      </section>

      {list.length === 0 && <p className="ui-hint ledger-empty">还没有。也可以跟 {ai} 说「房租每月 1 号扣 2000」。</p>}
      {list.length > 0 && (
        <div className="ui-list-card">
          {list.map((r) => (
            <button key={r.id} className={`ledger-row press ${r.active ? "" : "off"}`} onClick={() => open(r)}>
              <span className="ic">{r.kind === "save" ? "🎀" : r.kind === "in" ? "💰" : "🔁"}</span>
              <span className="grow">
                <span className="t">
                  {r.note || r.category}
                  {r.byWho === "ai" && <em className="ledger-his">{ai}设的</em>}
                </span>
                <span className="q">
                  {[
                    everyText(r),
                    r.active ? (r.next ? `下次 ${Number(r.next.slice(5, 7))}/${Number(r.next.slice(8))}` : "到期了") : "停了",
                    r.kind === "save" ? `存进${fundName(r.toFundId)}` : bookName(r.bookId),
                    r.fundId ? (r.kind === "in" ? `收进${fundName(r.fundId)}` : `从${fundName(r.fundId)}`) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className={`amt ${r.kind === "in" ? "in" : ""}`}>
                {r.kind === "in" ? "+" : r.kind === "save" ? "存" : "-"}
                {yuan(r.amountCents)}
              </span>
            </button>
          ))}
        </div>
      )}

      <BottomSheet open={!!draft} onClose={() => setDraft(null)} title={draft?.id ? "改这条" : "加一条固定收支"} tall>
        {draft && (
          <div className="ui-form">
            <div className="ui-seg ledger-kind ledger-seg3">
              {(
                [
                  ["out", "支出"],
                  ["in", "收入"],
                  ["save", "存进手头资金"],
                ] as const
              ).map(([k, t]) => (
                <button key={k} type="button" className={draft.kind === k ? "on" : ""} onClick={() => setDraft({ ...draft, kind: k, category: "" })}>
                  {t}
                </button>
              ))}
            </div>
            <label className="ui-field ledger-amount">
              <span>多少（元）</span>
              <input type="number" inputMode="decimal" min={0} step="0.01" placeholder="0.00" value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} />
            </label>
            <label className="ui-field">
              <span>是什么</span>
              <input value={draft.note} maxLength={60} placeholder="房租、视频会员、工资、宠物基金……" onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
            </label>
            <div className="ui-seg ledger-kind ledger-seg3">
              {(
                [
                  ["month", "每月"],
                  ["week", "每周"],
                  ["day", "每天"],
                ] as const
              ).map(([k, t]) => (
                <button key={k} type="button" className={draft.every === k ? "on" : ""} onClick={() => setDraft({ ...draft, every: k, onDay: 1 })}>
                  {t}
                </button>
              ))}
            </div>
            {draft.every === "week" && (
              <div className="ui-chips">
                {[1, 2, 3, 4, 5, 6, 7].map((d) => (
                  <button key={d} type="button" className={`ui-choice ${draft.onDay === d ? "on" : ""}`} onClick={() => setDraft({ ...draft, onDay: d })}>
                    {WEEK[d]}
                  </button>
                ))}
              </div>
            )}
            {draft.every === "month" && (
              <label className="ui-field">
                <span>几号（写 31 就是每月最后一天）</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={31}
                  value={draft.onDay}
                  onChange={(e) => setDraft({ ...draft, onDay: Math.max(1, Math.min(31, Math.round(Number(e.target.value)) || 1)) })}
                />
              </label>
            )}

            {draft.kind === "save" ? (
              <>
                <FundChips label="存进哪" funds={funds} value={draft.toFundId} none="还没选" onChange={(id) => setDraft({ ...draft, toFundId: id })} />
                {funds.length === 0 && <p className="ledger-hint">先去「手头资金」加一处（比如宠物基金），再回来设。</p>}
                <FundChips
                  label="从哪挪出来（可以不选）"
                  funds={funds.filter((f) => f.id !== draft.toFundId)}
                  value={draft.fundId}
                  none="不选"
                  onChange={(id) => setDraft({ ...draft, fundId: id })}
                />
                {to && <p className="ledger-hint">{to.spentOnSave ? `「${to.name}」是存进去就算花销的：每次存的同时记一笔支出。` : "只是钱换个地方放，不算花销。"}</p>}
              </>
            ) : (
              funds.length > 0 && (
                <FundChips
                  label={draft.kind === "in" ? "收进哪处手头资金（可以不选）" : "从哪处手头资金扣（可以不选）"}
                  funds={funds}
                  value={draft.fundId}
                  none="不选"
                  onChange={(id) => setDraft({ ...draft, fundId: id })}
                />
              )
            )}

            {needCat && (
              <div className="ledger-catgrid">
                {cats[catKind].map((c) => (
                  <button
                    key={c.name}
                    type="button"
                    className={`press ${draft.category === c.name ? "on" : ""}`}
                    onClick={() => (buzz(), setDraft({ ...draft, category: draft.category === c.name ? "" : c.name }))}
                  >
                    <span>{c.icon}</span>
                    {c.name}
                  </button>
                ))}
              </div>
            )}
            {needCat && books.length > 1 && (
              <div className="ui-field">
                <span>记到哪本</span>
                <div className="ui-chips">
                  {books
                    .filter((b) => !b.archived)
                    .map((b) => (
                      <button key={b.id} type="button" className={`ui-choice ${draft.bookId === b.id ? "on" : ""}`} onClick={() => setDraft({ ...draft, bookId: b.id })}>
                        {b.icon} {b.name}
                      </button>
                    ))}
                </div>
              </div>
            )}
            <label className="ui-field">
              <span>从哪天起算（以前手记过的日子别往前设，不然会重记）</span>
              <input type="date" value={draft.startDate} onChange={(e) => e.target.value && setDraft({ ...draft, startDate: e.target.value })} />
            </label>
            {draft.id != null && (
              <label className="ui-toggle-row">
                <span>
                  还在用
                  <small>关掉就停了，已经记过的不动</small>
                </span>
                <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
              </label>
            )}
          </div>
        )}
        <div className="ui-sheet-actions">
          {draft?.id != null && (
            <button className="ui-btn ghost danger" onClick={() => void remove()}>
              删除
            </button>
          )}
          <button
            className="ui-btn"
            onClick={() => void save()}
            disabled={!draft || !(Number(draft.amount) > 0) || (draft.kind === "save" && !draft.toFundId)}
          >
            存好
          </button>
        </div>
      </BottomSheet>
    </>
  );
}
