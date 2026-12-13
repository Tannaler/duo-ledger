import { AI, ME } from "./config";
import { def, type Tool } from "./tool";
import { bookByName, listBooks, saveBook, yuan } from "./ledger";
import {
  FUND_KINDS,
  fundByName,
  fundMoves,
  fundNames,
  fundTotals,
  getSweep,
  listFunds,
  MOVE_REASON,
  moveMoney,
  saveFund,
  setSweep,
  type Fund,
  type FundKind,
} from "./funds";
import { describeRepeat, getRepeat, listRepeats, listSweeps, monthNet, saveRepeat, tickLedger } from "./repeat";
import { todayYmd, isYmd } from "./dates";



const cents = (v: unknown): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = Math.round(Number(String(v).replace(/[¥￥,，\s元]/g, "")) * 100);
  return Number.isFinite(n) ? n : null;
};

const kindOf = (v: unknown): FundKind | undefined => {
  const s = String(v ?? "");
  if (s === "fixed" || /固定|不能动|定期|房租/.test(s)) return "fixed";
  if (s === "purpose" || /专门|专用|小荷包/.test(s)) return "purpose";
  if (s === "free" || /自由|能动|能花|随便/.test(s)) return "free";
  return undefined;
};

const fundText = (f: Fund) =>
  `${f.name} ${yuan(f.balanceCents)} 元${f.place ? `（${f.place}）` : ""}${f.note ? ` · ${f.note}` : ""}${f.spentOnSave ? " · 存进去就算花销" : ""}`;

export function fundsLine(): string {
  const funds = listFunds();
  if (!funds.length) return "";
  const t = fundTotals(funds);
  return (
    `手头资金一共 ${yuan(t.total)} 元：` +
    (["free", "fixed", "purpose"] as FundKind[])
      .map((k) => {
        const list = funds.filter((f) => f.kind === k);
        return list.length ? `${FUND_KINDS[k].label} ${list.map((f) => `${f.name} ${yuan(f.balanceCents)}`).join("、")}` : "";
      })
      .filter(Boolean)
      .join("；")
  );
}

function lookFunds(name?: string): string {
  const funds = listFunds();
  if (!funds.length) return `还没记手头资金。${ME}说了钱在哪、有多少，用 ledger_money set 一处一处记。`;
  if (name) {
    const f = fundByName(name);
    if (!f) return `没有「${name}」。现在有：${fundNames()}`;
    const moves = fundMoves(f.id, 15);
    return [
      `${FUND_KINDS[f.kind].label} · ${fundText(f)}`,
      "最近的变动：",
      ...moves.map((m) => `${m.date} ${MOVE_REASON[m.reason] ?? m.reason} ${m.deltaCents >= 0 ? "+" : ""}${yuan(m.deltaCents)} → ${yuan(m.balanceAfter)}${m.note ? ` · ${m.note}` : ""}`),
    ].join("\n");
  }
  const t = fundTotals(funds);
  const lines = [`手头资金一共 ${yuan(t.total)} 元。`];
  for (const k of ["free", "fixed", "purpose"] as FundKind[]) {
    const list = funds.filter((f) => f.kind === k);
    if (list.length) lines.push(`【${FUND_KINDS[k].label} ${yuan(list.reduce((s, f) => s + f.balanceCents, 0))}】` + list.map(fundText).join("；"));
  }
  const s = getSweep();
  lines.push(s.to ? `月底结余：每月 1 号把上个月全部账本的收入减支出划进「${s.to.name}」${s.from ? `（从「${s.from.name}」挪出）` : ""}` : "月底结余：没开");
  const last = listSweeps(1)[0];
  if (last) lines.push(`上一次：${last.month} 结余 ${yuan(last.cents)}${last.cents > 0 ? " 已划进去" : "，没划"}`);
  const thisMonth = monthNet(todayYmd().slice(0, 7));
  lines.push(`这个月到现在：收入 ${yuan(thisMonth.inCents)}，支出 ${yuan(thisMonth.outCents)}，结余 ${yuan(thisMonth.net)}`);
  lines.push("余额以用户报的数为准；记账时写了「从哪付」才跟着扣。");
  return lines.join("\n");
}

export function buildLedgerMoreTools(): Tool[] {
  return [
    {
      definition: def(
        "ledger_money",
        `${ME}的手头资金：手上的钱分几处放、各多少（固定存着不能动的、能自由支配的、专门给某样的比如宠物基金）。` +
          "听到「固定存款 6000 是房租不能动」「支付宝里能花的 1200」，就用 set 一处一处记下，以后报了新的数再 set 一次。" +
          "action：look 看全部（填 name 看那一处最近怎么变的）；set 记用户报的数（没有这一处就新建）；move 从一处挪到另一处；" +
          "change 改名字、类、在哪、备注，或者 archive 收起来；month_end 设每月 1 号把上个月结余（全部账本收入减支出）自动划进哪处，to 填「关」就关掉。",
        {
          action: { type: "string", enum: ["look", "set", "move", "change", "month_end"], description: "默认 look" },
          name: { type: "string", description: `哪一处，比如「支付宝」「固定存款」「宠物基金」。现在有：${fundNames() || "（还没有）"}` },
          balance: { type: "number", description: "set：现在有多少（元）" },
          kind: {
            type: "string",
            enum: ["free", "fixed", "purpose"],
            description: "set/change：free 能自由支配的（默认）/ fixed 固定存着不能动的 / purpose 专门给某样的",
          },
          place: { type: "string", description: "set/change：放在哪，支付宝、微信、银行卡、现金……" },
          note: { type: "string", description: "set/change：一句备注，比如「房租，不能动」；move：为什么挪" },
          spent_on_save: {
            type: "boolean",
            description: "set/change：存进去的时候就当花销记（像宠物基金：存进去就记支出，之后从里面花不另记）",
          },
          new_name: { type: "string", description: "change：改成什么名字" },
          archive: { type: "boolean", description: "change：true 收起来（不用了），false 拿回来" },
          from: { type: "string", description: "move：从哪处挪出来；month_end：结余从哪处挪出（可选，不填就只往 to 里加）" },
          to: { type: "string", description: "move：挪到哪处；month_end：划进哪处，填「关」就关掉" },
          amount: { type: "number", description: "move：挪多少（元）" },
        }
      ),
      handler: (a) => {
        const action = String(a.action ?? "look");
        if (action === "look") return lookFunds(a.name ? String(a.name) : undefined);

        if (action === "set") {
          const name = String(a.name ?? "").trim();
          if (!name) return "set 要写是哪一处（name）";
          const bal = cents(a.balance);
          if (bal == null) return "现在有多少？balance 写元";
          const was = listFunds(true).find((f) => f.name === name) ?? fundByName(name);
          const f = saveFund(
            {
              name: was ? undefined : name,
              kind: kindOf(a.kind),
              place: a.place as string | undefined,
              note: a.note as string | undefined,
              spentOnSave: a.spent_on_save === undefined ? undefined : !!a.spent_on_save,
              balanceCents: bal,
              archived: was?.archived ? false : undefined,
            },
            was?.id,
            "ai"
          );
          if (typeof f === "string") return f;
          return `定好了：${was ? "" : "新记了一处，"}${FUND_KINDS[f.kind].label} · ${fundText(f)}。\n${fundsLine()}`;
        }

        if (action === "move") {
          const amt = cents(a.amount);
          if (!amt || amt <= 0) return "挪多少？amount 写元";
          const from = a.from ? fundByName(String(a.from)) : null;
          const to = a.to ? fundByName(String(a.to)) : null;
          if (a.from && !from) return `没有「${a.from}」。现在有：${fundNames()}`;
          if (a.to && !to) return `没有「${a.to}」。现在有：${fundNames()}`;
          const err = moveMoney(from?.id ?? null, to?.id ?? null, amt, { note: String(a.note ?? ""), byWho: "ai" });
          if (err) return err;
          return `挪好了：${from ? `「${from.name}」` : "外面"} → ${to ? `「${to.name}」` : "拿出去"} ${yuan(amt)} 元。\n${fundsLine()}`;
        }

        if (action === "change") {
          const f = fundByName(String(a.name ?? "")) ?? listFunds(true).find((x) => x.name === String(a.name ?? "").trim());
          if (!f) return `没有「${a.name ?? ""}」。现在有：${fundNames()}`;
          const r = saveFund(
            {
              name: a.new_name ? String(a.new_name) : undefined,
              kind: kindOf(a.kind),
              place: a.place as string | undefined,
              note: a.note as string | undefined,
              spentOnSave: a.spent_on_save === undefined ? undefined : !!a.spent_on_save,
              archived: a.archive === undefined ? undefined : !!a.archive,
            },
            f.id,
            "ai"
          );
          if (typeof r === "string") return r;
          return `改好了：${r.archived ? "（收起来了）" : ""}${FUND_KINDS[r.kind].label} · ${fundText(r)}`;
        }

        if (action === "month_end") {
          const off = !a.to || /^(关|不|停|off|none)/i.test(String(a.to).trim());
          if (off) {
            setSweep(null, null);
            return "月底结余不再自动划了。";
          }
          const to = fundByName(String(a.to));
          if (!to) return `没有「${a.to}」。现在有：${fundNames() || "（还没有，先 set 一处）"}`;
          const from = a.from ? fundByName(String(a.from)) : null;
          if (a.from && !from) return `没有「${a.from}」。现在有：${fundNames()}`;
          const err = setSweep(to.id, from?.id ?? null);
          if (err) return err;
          const s = getSweep();
          return `定好了：每月 1 号把上个月全部账本的「收入 − 支出」划进「${to.name}」${from ? `，从「${from.name}」挪出` : ""}；是负的就不划。从 ${s.since} 这个月算起，之前的不补。`;
        }
        return "action 只能是 look / set / move / change / month_end";
      },
    },
    {
      definition: def(
        "ledger_repeat",
        "固定收支：每月、每周、每天到日子账本自己记，不用到点手动记。" +
          "kind：out 固定支出（房租每月 1 号）、in 固定收入（工资每月 15 号）、save 往一处手头资金里存（宠物基金每周一）。" +
          "save 存进的那处要是「存进去就算花销」的（宠物基金），会同时记一笔支出；不是的话只是钱换个地方放。" +
          "action：add 新设一条；list 看全部和下次哪天；change 改（填 id）；stop 停掉（填 id）。" +
          "新设的从 start 那天起算（默认今天），以前已经手记过的日子别再往前设，不然会重记。",
        {
          action: { type: "string", enum: ["add", "list", "change", "stop"], description: "默认 list" },
          id: { type: "number", description: "change / stop：哪一条" },
          kind: { type: "string", enum: ["out", "in", "save"], description: "add/change：支出 / 收入 / 存进手头资金" },
          amount: { type: "number", description: "多少（元）" },
          what: { type: "string", description: "是什么，几个字：房租、视频会员、工资、宠物基金" },
          every: { type: "string", enum: ["month", "week", "day"], description: "每月 / 每周 / 每天" },
          on: { type: "number", description: "every=month 填几号（1～31，大于当月天数就是最后一天）；every=week 填周几（1 周一…7 周日）" },
          category: { type: "string", description: "分类（可选，不填按 what 猜）" },
          book: { type: "string", description: `记进哪本（可选）。现在有：${listBooks().map((b) => b.name).join("、")}` },
          from: { type: "string", description: "out：从哪处手头资金扣；save：从哪处挪出来（可选）" },
          into: { type: "string", description: "in：收进哪处（可选）；save：存进哪处（必填）" },
          start: { type: "string", description: "从哪天起，YYYY-MM-DD（默认今天）" },
          end: { type: "string", description: "到哪天为止（可选）" },
        }
      ),
      handler: (a) => {
        const action = String(a.action ?? "list");
        if (action === "list") {
          const all = listRepeats(true);
          return all.length ? `固定收支：\n${all.map(describeRepeat).join("\n")}` : "还没有固定收支。";
        }
        if (action === "stop") {
          const r = getRepeat(Number(a.id));
          if (!r) return "没有这一条";
          saveRepeat({ active: false }, r.id, "ai");
          return `停了：${describeRepeat(getRepeat(r.id)!)}。已经记过的不动。`;
        }
        const pick = (v: unknown) => {
          if (v === undefined) return { id: undefined as number | null | undefined };
          const s = String(v).trim();
          if (!s || /^(无|没有|不)$/.test(s)) return { id: null };
          const f = fundByName(s);
          return f ? { id: f.id } : { err: `没有「${s}」这处手头资金。现在有：${fundNames() || "（还没有）"}` };
        };
        const from = pick(a.from);
        const into = pick(a.into);
        if ("err" in from) return from.err!;
        if ("err" in into) return into.err!;
        const base = action === "change" ? getRepeat(Number(a.id)) : null;
        if (action === "change" && !base) return "没有这一条";
        if (action !== "add" && action !== "change") return "action 只能是 add / list / change / stop";
        const kind = a.kind ?? base?.kind ?? "out";
        if (action === "add" && (a.amount === undefined || !a.every)) return "add 要写 amount（多少）和 every（每月/每周/每天）";
        if (action === "add" && a.every !== "day" && a.on === undefined) return a.every === "week" ? "每周几？on 填 1～7（1 是周一）" : "每月几号？on 填 1～31";
        const r = saveRepeat(
          {
            kind,
            amount: a.amount,
            note: a.what,
            category: a.category,
            book: a.book,
            every: a.every,
            onDay: a.on,
            fundId: kind === "in" ? into.id : from.id,
            toFundId: kind === "save" ? into.id : undefined,
            startDate: isYmd(a.start) ? a.start : undefined,
            endDate: a.end === undefined ? undefined : isYmd(a.end) ? a.end : null,
            active: action === "change" ? true : undefined,
          },
          base?.id,
          "ai"
        );
        if (typeof r === "string") return r;
        const ran = tickLedger();
        return `${action === "add" ? "定好了" : "改好了"}：${describeRepeat(getRepeat(r.id)!)}${ran.length ? `\n今天到日子的已经记上了：${ran.join("；")}` : ""}`;
      },
    },
    {
      definition: def(
        "ledger_book",
        "新开一本账本，或者改一本的名字、图标、每月预算、每周预算（周一到周日，只算支出），不用了可以收起来。删账本只能在网页上删。",
        {
          action: { type: "string", enum: ["new", "change"], description: "new 新开 / change 改" },
          name: { type: "string", description: `哪本（change）或新本叫什么（new）。现在有：${listBooks().map((b) => b.name).join("、")}` },
          new_name: { type: "string", description: "change：改成什么名字" },
          icon: { type: "string", description: "一个表情，比如 ✈️ 🐾 💞（可选）" },
          month_budget: { type: "number", description: "每月预算（元），0 = 不设" },
          week_budget: { type: "number", description: "每周预算（元），0 = 不设" },
          archive: { type: "boolean", description: "change：true 收起来" },
        },
        ["action", "name"]
      ),
      handler: (a) => {
        const budget = (v: unknown) => (v === undefined ? undefined : cents(v) || null);
        if (a.action === "new") {
          const b = saveBook({
            name: String(a.name ?? ""),
            icon: a.icon ? String(a.icon) : undefined,
            budgetCents: budget(a.month_budget),
            weekBudgetCents: budget(a.week_budget),
          });
          if (typeof b === "string") return b;
          return `开好了新账本「${b.icon} ${b.name}」${b.budgetCents ? `，每月预算 ${yuan(b.budgetCents)}` : ""}${b.weekBudgetCents ? `，每周预算 ${yuan(b.weekBudgetCents)}` : ""}。记账时 book 填它就记进去。`;
        }
        const was = listBooks(true).find((b) => b.name === String(a.name ?? "").trim()) ?? bookByName(String(a.name ?? ""));
        const b = saveBook(
          {
            name: a.new_name ? String(a.new_name) : undefined,
            icon: a.icon ? String(a.icon) : undefined,
            budgetCents: budget(a.month_budget),
            weekBudgetCents: budget(a.week_budget),
            archived: a.archive === undefined ? undefined : !!a.archive,
          },
          was.id
        );
        if (typeof b === "string") return b;
        return `改好了：${b.icon} ${b.name}${b.archived ? "（收起来了）" : ""} · 每月预算 ${b.budgetCents ? yuan(b.budgetCents) : "不设"} · 每周预算 ${b.weekBudgetCents ? yuan(b.weekBudgetCents) : "不设"}`;
      },
    },
  ];
}
