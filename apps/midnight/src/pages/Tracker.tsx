import { useEffect, useMemo, useRef, useState } from "react";
import { ask, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Download, FileText, Pencil, Play, Plus, Square, Timer, Trash2 } from "lucide-react";
import { errorMessage, centsToInput, clock, duration, isoDate, money, parseMoney, todayIso, useQuery, dataChanged, useDataChanged, useRetained, useTick, useMoment, Badge, Button, Card, DateInput, DateTimeInput, Dialog, Empty, Field, Input, Meta, Meter, PageHeader, Select, Sheet, Skeleton, Tabs, Textarea, Toggle, useToast, lang, locale, t, maskName, cx, FIGURE, FIGURE_LG, Sep, ListGroup, ListRow } from "@mid/ui";
import { api, type Entry, type Project } from "../lib/api";
import { hours } from "../lib/format";
import { useApp } from "../lib/nav";
import { queries } from "../lib/queries";
import { TrackerCalendar } from "../components/TrackerCalendar";
import { PastWeeksBanner, WeeklyLimitBar } from "../components/WeeklyLimit";
import { Focus } from "../components/layout";

interface ProjectDraft {
  id?: string;
  name: string;
  description: string;
  customer_id: string;
  rate: string;
  pricing: "hourly" | "fixed";
  fixedPrice: string;
  estimate: string;
  startDate: string;
  endDate: string;
  actual: string | null;
  billable: boolean;
  completed: boolean;
}

const budgetTone = (seconds: number, estimate: number) => (seconds / 3600 >= estimate ? "neg" : seconds / 3600 >= estimate * 0.8 ? "warn" : "pos");

function toLocalInput(ts: string): string {
  const d = new Date(ts);
  return `${isoDate(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const time = (ts: string) => new Date(ts).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });

function workPeriod(first: string | null, last: string | null): string {
  if (!first || !last) return t("No time tracked yet");
  return first === last ? shortDate(first) : `${shortDate(first)} – ${shortDate(last)}`;
}

function shortDate(iso: string): string {
  const [y, m, d] = iso.split("-");
  return lang() === "de" ? `${d}.${m}.${y.slice(2)}` : `${d}/${m}/${y.slice(2)}`;
}

function projectPeriod(p: Project): { text: string; planned: boolean } | null {
  if (p.status === "completed") return p.first_date ? { text: workPeriod(p.first_date, p.finished_date), planned: false } : null;
  const start = p.first_date && (!p.start_date || p.first_date < p.start_date) ? p.first_date : p.start_date;
  const end = p.last_date && p.end_date && p.last_date > p.end_date ? p.last_date : p.end_date;
  if (!start && !end) return null;
  const text = start && end ? workPeriod(start, end) : start ? t("from {date}", { date: shortDate(start) }) : t("until {date}", { date: shortDate(end!) });
  return { text, planned: Boolean(p.start_date || p.end_date) };
}

function PeriodLabel({ p }: { p: Project }) {
  const period = projectPeriod(p);
  if (!period) return <>{t("No time tracked yet")}</>;
  return period.planned ? <span title={t("Approximate duration")}>{period.text}</span> : <>{period.text}</>;
}

function priceLabel(p: Project): string {
  if (p.fixed_price_cents != null) return money(p.fixed_price_cents, p.currency);
  return p.rate_cents ? t("{rate}/hr", { rate: money(p.rate_cents, p.currency) }) : "";
}

function monthTitle(yyyyMm: string): string {
  return new Date(`${yyyyMm}-01T12:00:00`).toLocaleDateString(locale(), { month: "long", year: "numeric" });
}

function OpenBadge({ cents, seconds, currency }: { cents: number; seconds: number; currency: string }) {
  return (
    <span title={t("{duration} unbilled", { duration: duration(seconds) })} className="inline-flex shrink-0">
      <Badge tone="warn" className="tabular">
        {t("{amount} unbilled", { amount: cents > 0 ? money(cents, currency) : duration(seconds) })}
      </Badge>
    </span>
  );
}

function ProjectDetail({
  project: current,
  onClose,
  onEdit,
  onNewEntry,
  onEditEntry,
  onBill,
  billing,
  onToggleCompleted,
}: {
  project: Project | null;
  onClose: () => void;
  onEdit: (p: Project) => void;
  onNewEntry: (projectId: string) => void;
  onEditEntry: (e: Entry) => void;
  onBill: (p: Project) => void;
  billing: boolean;
  onToggleCompleted: (p: Project, completed: boolean) => void;
}) {
  const project = useRetained(current);
  const entries = useQuery(queries.projectEntries(project?.id ?? null));
  useDataChanged(entries.reload);
  const months = useMemo(() => {
    const map = new Map<string, Entry[]>();
    for (const e of entries.data ?? []) {
      if (!e.stop) continue;
      const key = e.date.slice(0, 7);
      map.set(key, [...(map.get(key) ?? []), e]);
    }
    return [...map.entries()];
  }, [entries.data]);

  if (!project) return null;
  const billed = project.total_seconds - project.unbilled_seconds;
  const pct = project.estimate_hours ? (project.total_seconds / 3600 / project.estimate_hours) * 100 : null;

  return (
    <Sheet
      open={current !== null}
      wide
      onClose={onClose}
      title={project.name}
      footer={
        <>
          <Button icon={<Pencil className="size-3.5" />} onClick={() => onEdit(project)} className="mr-auto">
            {t("Edit project")}
          </Button>
          <Button icon={<Plus className="size-3.5" />} onClick={() => onNewEntry(project.id)}>
            {t("Add time")}
          </Button>
          {project.unbilled_seconds > 0 && project.billable && (
            <Button variant="primary" icon={<FileText className="size-3.5" />} loading={billing} onClick={() => onBill(project)}>
              {t("Bill")}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2 text-body text-muted">
          <span className="min-w-0 truncate">{maskName(project.customer_name) ?? t("No customer")}</span>
          {priceLabel(project) && <Badge className="tabular shrink-0">{priceLabel(project)}</Badge>}
          <span className="ml-auto shrink-0 whitespace-nowrap tabular-nums">
            <PeriodLabel p={project} />
          </span>
        </div>
        <section className="flex flex-col gap-3 rounded-lg bg-subtle px-3.5 py-3">
          <div className="flex items-end justify-between gap-3">
            <div>
              <div className="text-xs text-muted">{t("Total")}</div>
              <div className={FIGURE}>{duration(project.total_seconds)}</div>
            </div>
            {pct !== null && (
              <div className="tabular pb-1 text-xs text-muted">{t("{n} % of {total} hrs", { n: Math.round(pct), total: project.estimate_hours! })}</div>
            )}
          </div>
          {pct !== null && <Meter value={project.total_seconds / 3600} max={project.estimate_hours!} tone={budgetTone(project.total_seconds, project.estimate_hours!)} label={t("Budget")} />}
          <div className="grid grid-cols-2 gap-3 border-t border-line pt-3">
            <div>
              <div className="text-xs text-muted">{t("Billed")}</div>
              <div className="tabular text-body font-medium">{duration(billed)}</div>
            </div>
            <div>
              <div className="text-xs text-muted">{t("Outstanding")}</div>
              <div className="tabular flex items-baseline gap-2 text-body">
                <span className={cx("font-medium", project.unbilled_seconds > 0 && "text-warn")}>{duration(project.unbilled_seconds)}</span>
                {project.unbilled_cents > 0 && <span className="text-muted">{money(project.unbilled_cents, project.currency)}</span>}
              </div>
            </div>
          </div>
        </section>
        <Toggle checked={project.status === "completed"} onChange={(v) => onToggleCompleted(project, v)} label={t("Completed")} />
        {project.description && <p className="text-body leading-relaxed" data-selectable>{project.description}</p>}

        {entries.loading && !entries.data ? (
          <Skeleton />
        ) : months.length === 0 ? (
          <Empty icon={<Timer className="size-6" />} title={t("No time yet")} text={t("Start the timer or add time manually.")} />
        ) : (
          <div className="overflow-hidden rounded-lg border border-line">
            {months.map(([month, list]) => (
              <div key={month} className="border-b border-line last:border-0">
                <div className="flex justify-between border-b border-line bg-subtle px-4 py-1.5 text-xs text-muted">
                  <span>{monthTitle(month)}</span>
                  <span className="tabular">{duration(list.reduce((sum, e) => sum + e.duration, 0))}</span>
                </div>
                <div className="divide-y divide-line">
                  {list.map((e) => (
                    <button
                      type="button"
                      key={e.id}
                      onClick={() => onEditEntry(e)}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-body outline-none hover:bg-subtle focus-visible:bg-subtle"
                    >
                      <span className="tabular-nums w-24 shrink-0 text-muted">
                        {new Date(e.start).toLocaleDateString(locale(), { weekday: "short", day: "2-digit", month: "2-digit" })}
                      </span>
                      <span className="tabular-nums w-24 shrink-0 text-xs text-muted">
                        {time(e.start)}–{e.stop && time(e.stop)}
                      </span>
                      <span className="min-w-0 flex-1 truncate">{e.description ?? <span className="text-muted">{t("No description")}</span>}</span>
                      {e.billed ? <span className="tabular shrink-0 text-xs text-muted">{e.invoice_number ?? t("billed")}</span> : <span className="shrink-0 text-xs text-warn">{t("unbilled")}</span>}
                      <span className="tabular w-16 text-right">{duration(e.duration)}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Sheet>
  );
}

export default function Tracker() {
  const { go, params, settings } = useApp();
  const toast = useToast();
  const moment = useMoment();
  const projects = useQuery(queries.projects(true));
  const customers = useQuery(queries.customers());
  const [calMonth, setCalMonth] = useState(() => todayIso().slice(0, 7));
  const [calDay, setCalDay] = useState(todayIso);
  const entries = useQuery(queries.calendar(calMonth, settings.week_starts_on_monday));
  const calendar = entries.error ? null : entries.data;
  const running = useQuery(queries.running());
  const week = useQuery(queries.week());
  const [timerProject, setTimerProject] = useState("");
  const [timerNote, setTimerNote] = useState("");
  const [projectDraft, setProjectDraft] = useState<ProjectDraft | null>(null);
  const [entryDraft, setEntryDraft] = useState<{ id?: string; project_id: string; start: string; stop: string; description: string } | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [tab, setTab] = useState<"times" | "projects">("projects");
  const now = useTick(1000, Boolean(running.data));

  const active = (projects.data ?? []).filter((p) => p.status === "in_progress");

  useEffect(() => {
    if (!timerProject && active[0]) setTimerProject(active[0].id);
  }, [active, timerProject]);

  useEffect(() => {
    if (entries.error) toast.error(entries.error);
  }, [entries.error]);

  const opened = useRef<unknown>(null);
  useEffect(() => {
    if (!params.open || opened.current === params || !projects.data?.some((x) => x.id === params.open)) return;
    opened.current = params;
    setDetailId(params.open);
  }, [params, projects.data]);

  useDataChanged(() => {
    projects.reload();
    customers.reload();
    entries.reload();
    running.reload();
    week.reload();
  });

  const start = async () => {
    if (!timerProject) return toast.error(t("Create a project first"));
    try {
      await api.startTimer(timerProject, timerNote || null);
      setTimerNote("");
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const stop = async () => {
    await api.stopTimer();
    dataChanged();
  };

  const editProject = (p?: Project) =>
    setProjectDraft(
      p
        ? {
            id: p.id,
            name: p.name,
            description: p.description ?? "",
            customer_id: p.customer_id ?? "",
            rate: centsToInput(p.rate_cents),
            pricing: p.fixed_price_cents != null ? "fixed" : "hourly",
            fixedPrice: centsToInput(p.fixed_price_cents),
            estimate: p.estimate_hours?.toString() ?? "",
            startDate: p.start_date ?? "",
            endDate: p.end_date ?? "",
            actual: p.first_date ? workPeriod(p.first_date, p.finished_date ?? p.last_date) : null,
            billable: p.billable,
            completed: p.status === "completed",
          }
        : { name: "", description: "", customer_id: "", rate: "", pricing: "hourly", fixedPrice: "", estimate: "", startDate: "", endDate: "", actual: null, billable: true, completed: false },
    );

  const saveProject = async () => {
    if (!projectDraft) return;
    try {
      await api.saveProject({
        id: projectDraft.id,
        name: projectDraft.name,
        description: projectDraft.description || null,
        customer_id: projectDraft.customer_id || null,
        rate_cents: projectDraft.pricing === "hourly" ? parseMoney(projectDraft.rate) : null,
        fixed_price_cents: projectDraft.pricing === "fixed" ? (parseMoney(projectDraft.fixedPrice) ?? 0) : null,
        billable: projectDraft.billable,
        estimate_hours: projectDraft.estimate ? Number(projectDraft.estimate.replace(",", ".")) : null,
        start_date: projectDraft.startDate || null,
        end_date: projectDraft.endDate || null,
        status: projectDraft.completed ? "completed" : "in_progress",
      });
      setProjectDraft(null);
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const setProjectCompleted = async (p: Project, completed: boolean) => {
    try {
      await api.saveProject({
        id: p.id,
        name: p.name,
        description: p.description,
        customer_id: p.customer_id,
        rate_cents: p.rate_cents,
        fixed_price_cents: p.fixed_price_cents,
        currency: p.currency,
        billable: p.billable,
        estimate_hours: p.estimate_hours,
        start_date: p.start_date,
        end_date: p.end_date,
        status: completed ? "completed" : "in_progress",
      });
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const saveEntry = async () => {
    if (!entryDraft) return;
    try {
      await api.saveEntry({
        id: entryDraft.id,
        project_id: entryDraft.project_id,
        start: new Date(entryDraft.start).toISOString(),
        stop: new Date(entryDraft.stop).toISOString(),
        description: entryDraft.description || null,
      });
      setEntryDraft(null);
      dataChanged();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const newEntry = (projectId?: string, day?: string) => {
    const end = day && day !== todayIso() ? new Date(`${day}T10:00:00`) : new Date();
    const begin = new Date(end.getTime() - 3600_000);
    setEntryDraft({ project_id: projectId || timerProject || active[0]?.id || "", start: toLocalInput(begin.toISOString()), stop: toLocalInput(end.toISOString()), description: "" });
  };

  const editEntry = (e: Entry) => setEntryDraft({ id: e.id, project_id: e.project_id, start: toLocalInput(e.start), stop: toLocalInput(e.stop!), description: e.description ?? "" });

  const deleteEntry = async (id: string) => {
    if (await ask(t("Delete time entry?"), { title: t("Delete"), kind: "warning" })) {
      try {
        await api.deleteEntry(id);
        setEntryDraft(null);
        dataChanged();
      } catch (e) {
        toast.error(errorMessage(e));
      }
    }
  };

  const detail = (projects.data ?? []).find((p) => p.id === detailId) ?? null;

  const [invoicing, setInvoicing] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportPeriod, setExportPeriod] = useState(String(new Date().getFullYear()));
  const [exportFrom, setExportFrom] = useState(() => todayIso().slice(0, 8) + "01");
  const [exportTo, setExportTo] = useState(todayIso);
  const [exportCustomer, setExportCustomer] = useState("");
  const [exporting, setExporting] = useState(false);

  const exportTimesheet = async () => {
    const custom = exportPeriod === "custom";
    const from = custom ? exportFrom : `${exportPeriod}-01-01`;
    const to = custom ? exportTo : `${exportPeriod}-12-31`;
    if (!from || !to || to < from) return toast.error(t("Please choose a valid period"));
    const name = (customers.data ?? []).find((c) => c.id === exportCustomer)?.name;
    const target = await saveDialog({
      defaultPath: `${t("Time tracking")}-${custom ? `${from}_${to}` : exportPeriod}${name ? `-${name.replace(/[^\p{L}\p{N}]+/gu, "-")}` : ""}.pdf`,
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (!target) return;
    setExporting(true);
    setExportOpen(false);
    try {
      await moment.run(
        { title: t("Preparing time tracking export") },
        () => api.exportTimesheet(from, to, exportCustomer || null, target),
        (n) => ({ title: t("Time tracking exported"), detail: n === 1 ? t("1 entry") : t("{n} entries", { n }) }),
      );
      api.openPath(target).catch(() => {});
    } catch (e) {
      setExportOpen(true);
      toast.error(errorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  const billProject = async (p: Project) => {
    if (!p.customer_id) return go("invoices", { fromProject: p.id });
    setInvoicing(p.id);
    try {
      const inv = await api.invoiceUnbilledForCustomer(p.customer_id);
      toast.success(t("Invoice {number} created as draft", { number: inv.invoice_number }));
      dataChanged();
      go("invoices", { open: inv.id });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setInvoicing(null);
    }
  };

  const projectGroups = useMemo(() => {
    const list = projects.data ?? [];
    return [
      [t("In progress"), list.filter((p) => p.status !== "completed")],
      [t("Completed"), list.filter((p) => p.status === "completed")],
    ].filter(([, rows]) => rows.length > 0) as [string, Project[]][];
  }, [projects.data]);

  const runningSecs = running.data ? Math.max(0, (now - new Date(running.data.start).getTime()) / 1000) : 0;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("Time tracking")}
        subtitle={t("Track working time per project and bill it.")}
        actions={
          <Button icon={<Download className="size-3.5" />} onClick={() => setExportOpen(true)}>
            {t("Export")}
          </Button>
        }
        primary={{ label: t("New project"), icon: <Plus className="size-3.5" />, onClick: () => editProject() }}
      />

      <Focus
        footer={
          week.data &&
          (week.data.limit_hours > 0 ? (
            <WeeklyLimitBar week={week.data} running={running.data} now={now} />
          ) : (
            <span className="text-xs">
              <span className="font-medium">{t("This week")}</span>
              <Sep />
              <span className="tabular text-muted">{duration(week.data.tracked_seconds + (running.data && running.data.date >= week.data.week_start ? runningSecs : 0))}</span>
            </span>
          ))
        }
      >
        {running.data ? (
          <>
            <div className="mr-auto flex min-w-0 items-center gap-3">
              <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-neg" />
              <div className="min-w-0">
                <div className="truncate text-xs text-muted">
                  <Meta parts={[running.data.project_name, running.data.description ?? t("Running since {time}", { time: time(running.data.start) })]} />
                </div>
                <div className={FIGURE_LG}>{clock(runningSecs)}</div>
              </div>
            </div>
            <Button variant="primary" icon={<Square className="size-3.5" />} onClick={stop}>
              {t("Stop")}
            </Button>
          </>
        ) : (
          <div className="flex min-w-0 flex-1 basis-full items-center gap-2">
            <Select value={timerProject} onChange={(e) => setTimerProject(e.target.value)} className="w-72" aria-label={t("Project")}>
              {active.length === 0 && <option value="">{t("No project")}</option>}
              {active.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            <Input value={timerNote} onChange={(e) => setTimerNote(e.target.value)} placeholder={t("What are you working on?")} className="w-auto min-w-0 flex-1" onKeyDown={(e) => e.key === "Enter" && start()} />
            <Button variant="primary" icon={<Play className="size-3.5" />} onClick={start} disabled={!timerProject}>
              {t("Start")}
            </Button>
          </div>
        )}
      </Focus>

      {week.data && (
        <PastWeeksBanner
          week={week.data}
          onOpenWeek={(weekStart) => {
            setTab("times");
            setCalMonth(weekStart.slice(0, 7));
            setCalDay(weekStart);
          }}
          className="rounded-[10px] border border-neg/25 px-4 py-3"
        />
      )}

      <Tabs
        items={[
          { value: "projects", label: t("Projects"), count: active.length },
          { value: "times", label: t("Times") },
        ]}
        value={tab}
        onChange={setTab}
        actions={
          tab === "times" && (
            <Button size="sm" icon={<Plus className="size-3" />} onClick={() => newEntry()} disabled={active.length === 0}>
              {t("Add time")}
            </Button>
          )
        }
      />

      {tab === "projects" ? (
        <Card className="overflow-hidden">
          {projects.loading && !projects.data ? (
            <Skeleton />
          ) : (projects.data ?? []).length === 0 ? (
            <Empty icon={<Timer className="size-6" />} title={t("No projects yet")} text={t("Create a project with an hourly rate and start the timer.")} action={<Button onClick={() => editProject()}>{t("Create project")}</Button>} />
          ) : (
            projectGroups.map(([title, list]) => (
              <ListGroup key={title} title={title} aside={duration(list.reduce((s, p) => s + p.total_seconds, 0))}>
                {list.map((p) => (
                  <ListRow
                    key={p.id}
                    title={p.name}
                    badge={
                      p.billable && p.unbilled_seconds > 0 ? (
                        <OpenBadge cents={p.unbilled_cents} seconds={p.unbilled_seconds} currency={p.currency} />
                      ) : (
                        !p.billable && <Badge>{t("not billable")}</Badge>
                      )
                    }
                    meta={[maskName(p.customer_name) ?? t("No customer"), priceLabel(p)]}
                    value={duration(p.total_seconds)}
                    onClick={() => setDetailId(p.id)}
                  >
                    {p.estimate_hours ? (
                      <span className="mt-1.5 flex items-center gap-2">
                        <Meter
                          value={p.total_seconds / 3600}
                          max={p.estimate_hours}
                          tone={budgetTone(p.total_seconds, p.estimate_hours)}
                          label={t("Budget")}
                          className="max-w-48"
                        />
                        <span className="text-2xs text-muted">{t("{done} / {total} hrs", { done: hours(p.total_seconds), total: p.estimate_hours })}</span>
                      </span>
                    ) : null}
                  </ListRow>
                ))}
              </ListGroup>
            ))
          )}
        </Card>
      ) : (
        <TrackerCalendar
          month={calendar?.month ?? calMonth}
          onMonth={setCalMonth}
          selected={calDay}
          onSelect={(day) => {
            setCalDay(day);
            if (!day.startsWith(calMonth)) setCalMonth(day.slice(0, 7));
          }}
          entries={calendar?.list ?? []}
          onOpenProject={setDetailId}
          onNewEntry={(day) => newEntry(undefined, day)}
          onEditEntry={editEntry}
          onHomeOffice={async (day, applies) => {
            try {
              await api.setHomeOffice(day, applies);
              dataChanged();
            } catch (e) {
              toast.error(errorMessage(e));
            }
          }}
          canAdd={active.length > 0}
          mondayFirst={calendar?.mondayFirst ?? settings.week_starts_on_monday}
          weeklyLimitHours={settings.weekly_hours_limit}
        />
      )}

      <Dialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        title={t("Export time tracking")}
        footer={
          <>
            <Button onClick={() => setExportOpen(false)}>{t("Cancel")}</Button>
            <Button variant="primary" icon={<Download className="size-3.5" />} loading={exporting} onClick={exportTimesheet}>
              {t("Export as PDF")}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field label={t("Period")}>
            <Select value={exportPeriod} onChange={(e) => setExportPeriod(e.target.value)}>
              {[0, 1, 2, 3].map((back) => {
                const y = new Date().getFullYear() - back;
                return (
                  <option key={y} value={y}>
                    {t("Fiscal year {year}", { year: y })}
                  </option>
                );
              })}
              <option value="custom">{t("Custom period…")}</option>
            </Select>
          </Field>
          {exportPeriod === "custom" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("From")}>
                <DateInput value={exportFrom} onChange={(v) => setExportFrom(v)} />
              </Field>
              <Field label={t("To")}>
                <DateInput value={exportTo} onChange={(v) => setExportTo(v)} />
              </Field>
            </div>
          )}
          <Field label={t("Customer")}>
            <Select value={exportCustomer} onChange={(e) => setExportCustomer(e.target.value)}>
              <option value="">{t("All customers")}</option>
              {(customers.data ?? []).map((c) => (
                <option key={c.id!} value={c.id!}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Dialog>

      <ProjectDetail
        project={detail}
        onClose={() => setDetailId(null)}
        onEdit={editProject}
        onNewEntry={newEntry}
        onEditEntry={editEntry}
        onBill={billProject}
        billing={invoicing !== null}
        onToggleCompleted={setProjectCompleted}
      />

      <Dialog
        open={projectDraft !== null}
        onClose={() => setProjectDraft(null)}
        title={projectDraft?.id ? t("Edit project") : t("New project")}
        wide
        footer={
          <>
            {projectDraft?.id && (
              <Button
                variant="danger"
                className="mr-auto"
                onClick={async () => {
                  if (await ask(t("Delete project and all its time entries?"), { title: t("Delete"), kind: "warning" })) {
                    await api.deleteProject(projectDraft.id!);
                    setProjectDraft(null);
                    dataChanged();
                  }
                }}
              >
                {t("Delete")}
              </Button>
            )}
            <Button onClick={() => setProjectDraft(null)}>{t("Cancel")}</Button>
            <Button variant="primary" onClick={saveProject} disabled={!projectDraft?.name.trim()}>
              {t("Save")}
            </Button>
          </>
        }
      >
        {projectDraft && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("Name")}>
                <Input value={projectDraft.name} onChange={(e) => setProjectDraft({ ...projectDraft, name: e.target.value })} autoFocus />
              </Field>
              <Field label={t("Customer")}>
                <Select value={projectDraft.customer_id} onChange={(e) => setProjectDraft({ ...projectDraft, customer_id: e.target.value })}>
                  <option value="">{t("No customer")}</option>
                  {customers.data?.map((c) => (
                    <option key={c.id!} value={c.id!}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <section className="flex flex-col gap-3 rounded-lg bg-subtle px-3.5 py-3">
              <div className="grid grid-cols-3 gap-3">
                <Field label={t("Billing")}>
                  <Select value={projectDraft.pricing} onChange={(e) => setProjectDraft({ ...projectDraft, pricing: e.target.value as ProjectDraft["pricing"] })}>
                    <option value="hourly">{t("Hourly")}</option>
                    <option value="fixed">{t("Fixed price")}</option>
                  </Select>
                </Field>
                {projectDraft.pricing === "hourly" ? (
                  <Field label={t("Hourly rate")}>
                    <Input value={projectDraft.rate} onChange={(e) => setProjectDraft({ ...projectDraft, rate: e.target.value })} />
                  </Field>
                ) : (
                  <Field label={t("Fixed price")}>
                    <Input value={projectDraft.fixedPrice} onChange={(e) => setProjectDraft({ ...projectDraft, fixedPrice: e.target.value })} />
                  </Field>
                )}
                <Field label={t("Budget (hours)")}>
                  <Input value={projectDraft.estimate} onChange={(e) => setProjectDraft({ ...projectDraft, estimate: e.target.value })} placeholder={t("optional")} />
                </Field>
              </div>
            </section>
            <Toggle checked={projectDraft.billable} onChange={(v) => setProjectDraft({ ...projectDraft, billable: v })} label={t("Billable")} />
            {!(projectDraft.completed && projectDraft.actual) && (
              <div className="grid grid-cols-2 gap-3">
                <Field label={t("Approx. start")}>
                  <DateInput value={projectDraft.startDate} onChange={(v) => setProjectDraft({ ...projectDraft, startDate: v })} />
                </Field>
                <Field label={t("Approx. end")}>
                  <DateInput value={projectDraft.endDate} min={projectDraft.startDate || undefined} onChange={(v) => setProjectDraft({ ...projectDraft, endDate: v })} />
                </Field>
              </div>
            )}
            <Field label={t("Description")}>
              <Textarea value={projectDraft.description} onChange={(e) => setProjectDraft({ ...projectDraft, description: e.target.value })} />
            </Field>
          </>
        )}
      </Dialog>

      <Dialog
        open={entryDraft !== null}
        onClose={() => setEntryDraft(null)}
        title={entryDraft?.id ? t("Edit time entry") : t("Add time")}
        footer={
          <>
            {entryDraft?.id && (
              <Button variant="danger" icon={<Trash2 className="size-3.5" />} className="mr-auto" onClick={() => deleteEntry(entryDraft.id!)}>
                {t("Delete")}
              </Button>
            )}
            <Button onClick={() => setEntryDraft(null)}>{t("Cancel")}</Button>
            <Button variant="primary" onClick={saveEntry} disabled={!entryDraft?.project_id || !entryDraft.start || !entryDraft.stop}>
              {t("Save")}
            </Button>
          </>
        }
      >
        {entryDraft && (
          <>
            <Field label={t("Project")}>
              <Select value={entryDraft.project_id} onChange={(e) => setEntryDraft({ ...entryDraft, project_id: e.target.value })}>
                {(projects.data ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t("Start")}>
              <DateTimeInput value={entryDraft.start} onChange={(v) => setEntryDraft({ ...entryDraft, start: v })} />
            </Field>
            <Field label={t("End")}>
              <DateTimeInput value={entryDraft.stop} onChange={(v) => setEntryDraft({ ...entryDraft, stop: v })} />
            </Field>
            <Field label={t("Description")}>
              <Input value={entryDraft.description} onChange={(e) => setEntryDraft({ ...entryDraft, description: e.target.value })} />
            </Field>
          </>
        )}
      </Dialog>
    </div>
  );
}
