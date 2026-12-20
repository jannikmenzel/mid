import { useState } from "react";
import { Goal, Plus } from "lucide-react";
import { dataChanged, errorMessage, money, monthLabel, parseMoney, t, useDataChanged, useQuery, useToast, Button, Card, DateInput, DeleteButton, Empty, Field, Input, Kpi, Meta, Meter, Sheet, Skeleton } from "@mid/ui";
import { api, type SavingsGoal } from "../lib/api";
import { queries } from "../lib/queries";
import { NetWorthChart } from "./NetWorthChart";
import { MoneyInput } from "./MoneyInput";

type GoalTarget = SavingsGoal | "new" | null;
type Tone = "pos" | "warn" | "fg";

export function goalStatus(goal: SavingsGoal): { label: string | null; tone: Tone } {
  if (goal.reached) return { label: t("Reached"), tone: "pos" };
  if (goal.on_track === false) return { label: t("Too slow for {date}", { date: monthLabel(goal.target_date!.slice(0, 7)) }), tone: "warn" };
  if (goal.eta) return { label: t("Reached around {date}", { date: monthLabel(goal.eta.slice(0, 7)) }), tone: "fg" };
  return { label: null, tone: "fg" };
}

function monthsUntil(eta: string, now: Date): number {
  const [y, m] = eta.split("-").map(Number);
  return (y - now.getFullYear()) * 12 + m - 1 - now.getMonth();
}

export function expectedNote(goal: SavingsGoal, current: number, pace: number | null, now = new Date()): string {
  if (goal.reached) return t("{amount} above the target", { amount: money(Math.max(0, current - goal.target_cents)) });
  if (!goal.eta) return pace === null ? t("Not enough history yet") : t("Not in sight at the current pace");
  const months = Math.max(1, monthsUntil(goal.eta, now));
  if (months === 1) return t("in 1 month");
  return months < 24 ? t("in {n} months", { n: months }) : t("in {n} years", { n: Math.round(months / 12) });
}

const TEXT: Record<Tone, string> = { pos: "text-pos", warn: "text-warn", fg: "text-muted" };

function GoalRow({ goal, current, onOpen }: { goal: SavingsGoal; current: number; onOpen: () => void }) {
  const status = goalStatus(goal);
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full flex-col gap-2 border-b border-line px-4 py-3 text-left last:border-0 hover:bg-subtle">
        <span className="flex items-baseline gap-2 text-body">
          <span className="min-w-0 truncate font-medium">{goal.name}</span>
          <span className="tabular ml-auto shrink-0 text-xs text-muted">{Math.round(goal.progress * 100)} %</span>
        </span>
        <Meter value={goal.progress * 100} tone={status.tone} label={goal.name} />
        <Meta
          className="tabular text-xs text-muted"
          parts={[t("{current} of {target}", { current: money(Math.max(0, current)), target: money(goal.target_cents) }), status.label && <span className={TEXT[status.tone]}>{status.label}</span>]}
        />
      </button>
    </li>
  );
}

function Details({ goal, current, pace }: { goal: SavingsGoal; current: number; pace: number | null }) {
  const history = useQuery(queries.history("1y"));
  useDataChanged(history.reload);
  const status = goalStatus(goal);
  return (
    <div className="flex flex-col gap-3 border-b border-line pb-4">
      <div className="grid grid-cols-2 gap-3">
        <Kpi label={t("Still missing")} value={money(goal.remaining_cents)} sub={`${Math.round(goal.progress * 100)} %`} />
        <Kpi
          label={t("Pace")}
          value={pace === null ? "–" : money(pace, "EUR", { sign: true })}
          sub={pace === null ? t("From 3 months of history") : t("per month, last 12 months")}
          tone={pace !== null && pace < 0 ? "neg" : undefined}
        />
        <Kpi
          label={t("Expected to reach")}
          value={goal.reached ? t("Reached") : goal.eta ? monthLabel(goal.eta.slice(0, 7)) : "–"}
          sub={expectedNote(goal, current, pace)}
          tone={status.tone === "fg" ? undefined : status.tone}
        />
        {goal.target_date && (
          <Kpi label={t("Needed per month")} value={goal.needed_monthly_cents === null ? "–" : money(goal.needed_monthly_cents)} sub={t("until {date}", { date: monthLabel(goal.target_date.slice(0, 7)) })} />
        )}
      </div>
      <div className="px-1">{history.data ? <NetWorthChart points={history.data} series="total" height={160} /> : <Skeleton height={160} />}</div>
    </div>
  );
}

function GoalSheet({ target, current, pace, onClose }: { target: GoalTarget; current: number; pace: number | null; onClose: () => void }) {
  const toast = useToast();
  const existing = target && target !== "new" ? target : null;
  const key = target === "new" ? "new" : (target?.id ?? null);
  const [shown, setShown] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [due, setDue] = useState("");
  const [saving, setSaving] = useState(false);
  if (key !== shown) {
    setShown(key);
    if (key) {
      setName(existing?.name ?? "");
      setAmount(existing ? String(Math.round(existing.target_cents / 100)) : "");
      setDue(existing?.target_date ?? "");
    }
  }

  const save = async () => {
    const cents = parseMoney(amount);
    if (!cents || cents <= 0) {
      toast.error(t("Enter a valid amount"));
      return;
    }
    setSaving(true);
    try {
      await api.saveSavingsGoal({ id: existing?.id ?? null, name, target_cents: cents, target_date: due || null });
      toast.success(existing ? t("Savings goal saved") : t("Savings goal added"));
      dataChanged();
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={target !== null}
      onClose={onClose}
      title={existing ? existing.name : t("New savings goal")}
      footer={
        <>
          {existing && (
            <div className="mr-auto">
              <DeleteButton
                onConfirm={async () => {
                  try {
                    await api.deleteSavingsGoal(existing.id);
                    dataChanged();
                    onClose();
                  } catch (e) {
                    toast.error(errorMessage(e));
                  }
                }}
              />
            </div>
          )}
          <Button onClick={onClose} className="max-md:hidden">
            {t("Cancel")}
          </Button>
          <Button variant="primary" loading={saving} onClick={save}>
            {t("Save")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {existing && <Details goal={existing} current={current} pace={pace} />}
        <Field label={t("Name")}>
          <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus={!existing} />
        </Field>
        <Field label={t("Net worth to reach")}>
          <MoneyInput value={amount} onChange={setAmount} decimals={0} className="text-right" />
        </Field>
        <Field label={t("Target date")}>
          <DateInput value={due} onChange={setDue} />
        </Field>
      </div>
    </Sheet>
  );
}

export function SavingsGoals() {
  const query = useQuery(queries.savingsGoals());
  useDataChanged(query.reload);
  const [target, setTarget] = useState<GoalTarget>(null);
  const data = query.data;
  const live = target && target !== "new" ? (data?.goals.find((g) => g.id === target.id) ?? target) : target;

  return (
    <>
      <Card
        title={t("Savings goals")}
        actions={
          data &&
          data.goals.length > 0 && (
            <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setTarget("new")}>
              {t("Add")}
            </Button>
          )
        }
      >
        {!data ? (
          <div className="p-4">
            <Skeleton rows={3} />
          </div>
        ) : data.goals.length === 0 ? (
          <Empty
            icon={<Goal className="size-6" />}
            title={t("No savings goal yet")}
            text={t("Set an amount your net worth should reach.")}
            action={
              <Button variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setTarget("new")}>
                {t("Add savings goal")}
              </Button>
            }
          />
        ) : (
          <ul>
            {data.goals.map((g) => (
              <GoalRow key={g.id} goal={g} current={data.net_worth_cents} onOpen={() => setTarget(g)} />
            ))}
          </ul>
        )}
      </Card>
      <GoalSheet target={live} current={data?.net_worth_cents ?? 0} pace={data?.monthly_change_cents ?? null} onClose={() => setTarget(null)} />
    </>
  );
}
