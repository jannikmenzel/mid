import { useEffect, useRef, useState, type ReactNode } from "react";
import { Copy, FileDown, ListFilter, Pencil, Plus, Search, Tag, Trash2 } from "lucide-react";
import {
  ActionMenu,
  Amount,
  AnimatedMoney,
  AutocompleteInput,
  Badge,
  Button,
  Card,
  CashflowChart,
  CategoryBadge,
  CategoryDot,
  Checkbox,
  CommandPalette,
  CurrencySelect,
  cx,
  DateInput,
  DateTimeInput,
  DeleteButton,
  Dialog,
  Empty,
  ErrorNote,
  Fact,
  Facts,
  Field,
  IconButton,
  InfoDialog,
  Input,
  Kpi,
  Meter,
  MomentStroke,
  MultiSelect,
  PageHeader,
  PercentInput,
  PickSelect,
  Placeholder,
  PrivacyToggle,
  Section,
  Segmented,
  Select,
  Sheet,
  Skeleton,
  Tabs,
  TagInput,
  Textarea,
  ThemePicker,
  TimeInput,
  Toggle,
  ToolButton,
  Trend,
  t,
  todayIso,
  useMoment,
  useTheme,
  useToast,
  type MonthRow,
  type PaletteItem,
  type Theme,
} from "@mid/ui";

const GROUPS = [
  { id: "actions", title: t("Actions") },
  { id: "fields", title: t("Fields") },
  { id: "choices", title: t("Choices") },
  { id: "structure", title: t("Structure") },
  { id: "figures", title: t("Figures") },
  { id: "feedback", title: t("Feedback") },
  { id: "overlays", title: t("Overlays") },
] as const;

type GroupId = (typeof GROUPS)[number]["id"];

const CATEGORIES = [
  { value: "rent", label: t("Rent"), color: "#3F5F9E", count: 12 },
  { value: "groceries", label: t("Groceries"), color: "#D2803F", count: 48 },
  { value: "travel", label: t("Travel"), color: "#6C9CC4", count: 7 },
  { value: "software", label: t("Software"), color: "#9470AE", count: 19 },
  { value: "insurance", label: t("Insurance"), color: "#85786D", count: 4 },
];

const CITIES = ["Berlin", "Bremen", "Dresden", "Hamburg", "Hannover", "Köln", "Leipzig", "München", "Münster"];

const FLOW = [
  [412000, 298000],
  [398000, 341000],
  [455000, 287000],
  [431000, 402000],
  [478000, 311000],
  [462000, 296000],
  [389000, 352000],
  [501000, 318000],
  [476000, 344000],
  [522000, 301000],
  [498000, 366000],
  [540000, 329000],
];

function lastMonths(): MonthRow[] {
  const now = new Date();
  return FLOW.map(([revenue, expenses], i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (FLOW.length - 1 - i), 1);
    return { month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, revenue_cents: revenue, expenses_cents: expenses, profit_cents: revenue - expenses };
  });
}

function Note(working: boolean) {
  return (
    <svg viewBox="0 0 64 64" className="size-[88px]" fill="none" stroke="currentColor" strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <MomentStroke d="M16 8h24l10 10v38H16z" at={100} ms={900} />
      {working ? <MomentStroke d="M24 30h16M24 38h12" at={800} ms={500} /> : <MomentStroke d="M24 35l6 6 11-12" at={100} ms={500} />}
    </svg>
  );
}

function Group({ id, title, text, children }: { id: GroupId; title: string; text: string; children: ReactNode }) {
  return (
    <section id={`kit-${id}`} data-kit-group={id} className="scroll-mt-20">
      <header className="mb-5 max-w-2xl">
        <h2 className="font-serif text-[22px] leading-tight tracking-tight">{title}</h2>
        <p className="mt-1 text-body text-fg/70">{text}</p>
      </header>
      <div className="@container">
        <div className="grid gap-x-3 @3xl:grid-cols-2">{children}</div>
      </div>
    </section>
  );
}

function Specimen({ name, note, children, wide }: { name: string | string[]; note: string; children: ReactNode; wide?: boolean }) {
  return (
    <article className={cx("row-span-2 mb-3 grid min-w-0 grid-rows-subgrid rounded-[10px] border border-line", wide && "@3xl:col-span-2")}>
      <header className="border-b border-line px-4 py-3">
        <div className="flex flex-wrap gap-1.5">
          {[name].flat().map((n) => (
            <code key={n} className="rounded bg-hover px-1.5 py-0.5 font-mono text-[11px] font-medium text-fg">
              {n}
            </code>
          ))}
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">{note}</p>
      </header>
      <div className="min-w-0 p-4 touch:p-5">{children}</div>
    </article>
  );
}

function Row({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("flex flex-wrap items-center gap-2", className)}>{children}</div>;
}

function useActiveGroup() {
  const [active, setActive] = useState<GroupId>(GROUPS[0].id);
  const ref = useRef<HTMLDivElement>(null);
  const jumping = useRef(false);
  const settle = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    const root = ref.current?.closest("main") ?? null;
    if (!root || typeof IntersectionObserver === "undefined") return;
    const seen = new Map<string, boolean>();
    const pick = () => {
      if (jumping.current) return;
      const bottom = root.scrollTop + root.clientHeight >= root.scrollHeight - 2;
      const first = bottom ? GROUPS[GROUPS.length - 1] : GROUPS.find((g) => seen.get(g.id));
      if (first) setActive(first.id);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set((e.target as HTMLElement).dataset.kitGroup!, e.isIntersecting);
        pick();
      },
      { root, rootMargin: "-80px 0px -60% 0px" },
    );
    const onScroll = () => {
      if (!jumping.current) return pick();
      clearTimeout(settle.current);
      settle.current = setTimeout(() => (jumping.current = false), 150);
    };
    root.querySelectorAll("[data-kit-group]").forEach((el) => observer.observe(el));
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      root.removeEventListener("scroll", onScroll);
      clearTimeout(settle.current);
    };
  }, []);
  const jump = (id: GroupId) => {
    setActive(id);
    jumping.current = true;
    clearTimeout(settle.current);
    settle.current = setTimeout(() => (jumping.current = false), 150);
    document.getElementById(`kit-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  return { ref, active, jump };
}

function Index({ active, onJump }: { active: GroupId; onJump: (id: GroupId) => void }) {
  return (
    <nav aria-label={t("Sections")} className="sticky top-2 z-20 mb-8 md:top-3">
      <div className="glass no-scrollbar flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-lg border p-1">
        {GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            onClick={() => onJump(g.id)}
            aria-current={active === g.id ? "true" : undefined}
            className={cx(
              "shrink-0 rounded-md border px-2.5 py-1 text-xs transition-colors duration-150 touch:px-3.5 touch:py-2",
              active === g.id ? "nav-active font-medium text-fg" : "border-transparent text-fg/70 hover:bg-hover hover:text-fg",
            )}
          >
            {g.title}
          </button>
        ))}
      </div>
    </nav>
  );
}

export default function KitPage() {
  const toast = useToast();
  const moment = useMoment();
  const [theme, setTheme] = useTheme();
  const { ref, active, jump } = useActiveGroup();

  const [title, setTitle] = useState("");
  const [city, setCity] = useState("");
  const [tags, setTags] = useState<string[]>(["q4", "office"]);
  const [percent, setPercent] = useState("19");
  const [date, setDate] = useState(todayIso());
  const [time, setTime] = useState("09:30");
  const [stamp, setStamp] = useState(`${todayIso()}T14:00`);
  const [category, setCategory] = useState("groceries");
  const [currency, setCurrency] = useState("EUR");
  const [repeat, setRepeat] = useState("monthly");
  const [filter, setFilter] = useState<string[]>(["rent", "travel"]);
  const [period, setPeriod] = useState<"month" | "quarter" | "year">("month");
  const [updates, setUpdates] = useState(true);
  const [hideOnStart, setHideOnStart] = useState(false);
  const [checked, setChecked] = useState<string[]>(["receipt"]);
  const [tab, setTab] = useState<"open" | "paid" | "all">("open");
  const [cents, setCents] = useState(1_284_350);
  const [dialog, setDialog] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [palette, setPalette] = useState(false);
  const [months] = useState(lastMonths);

  const check = (key: string) => (on: boolean) => setChecked((list) => (on ? [...list, key] : list.filter((k) => k !== key)));

  const paletteItems: PaletteItem[] = [
    { id: "new", group: t("Actions"), title: t("New entry"), icon: <Plus className="size-4" />, run: () => toast.success(t("Entry created")) },
    { id: "export", group: t("Actions"), title: t("Export as CSV"), icon: <FileDown className="size-4" />, run: () => toast.success(t("Export started")) },
    ...CATEGORIES.map((c) => ({ id: c.value, group: t("Categories"), title: c.label, meta: String(c.count), icon: <CategoryDot color={c.color} />, run: () => setCategory(c.value) })),
  ];

  return (
    <div ref={ref}>
      <PageHeader
        title={t("Kit")}
        subtitle={t("Every building block from @mid/ui, live. Switch the theme to check both.")}
        actions={
          <Segmented<Theme>
            items={[
              { value: "light", label: t("Light") },
              { value: "dark", label: t("Dark") },
              { value: "system", label: t("System") },
            ]}
            value={theme}
            onChange={setTheme}
          />
        }
      />
      <Index active={active} onJump={jump} />

      <div className="flex flex-col gap-12">
        <Group id="actions" title={t("Actions")} text={t("One primary button per view. Tools sit in headers, everything else goes into a menu.")}>
          <Specimen name="Button" note={t("primary, secondary, ghost and danger. Two sizes, with icon, busy or disabled.")}>
            <div className="flex flex-col gap-3">
              <Row>
                <Button variant="primary" icon={<Plus className="size-3.5" />}>
                  {t("New entry")}
                </Button>
                <Button icon={<FileDown className="size-3.5" />}>{t("Export")}</Button>
                <Button variant="ghost">{t("Cancel")}</Button>
                <Button variant="danger">{t("Remove")}</Button>
              </Row>
              <Row>
                <Button size="sm" variant="primary">
                  {t("Save")}
                </Button>
                <Button size="sm">{t("Small")}</Button>
                <Button size="sm" loading>
                  {t("Saving")}
                </Button>
                <Button size="sm" disabled>
                  {t("Disabled")}
                </Button>
              </Row>
            </div>
          </Specimen>
          <Specimen name={["ToolButton", "IconButton"]} note={t("Icon only. ToolButton for headers, IconButton inside rows and cards.")}>
            <Row className="gap-4">
              <Row className="gap-1">
                <ToolButton aria-label={t("New entry")} title={t("New entry")}>
                  <Plus className="size-4 touch:size-5" />
                </ToolButton>
                <ToolButton aria-label={t("Search")} title={t("Search")}>
                  <Search className="size-4 touch:size-5" />
                </ToolButton>
                <PrivacyToggle />
              </Row>
              <span className="h-5 w-px bg-line" aria-hidden />
              <Row className="gap-1">
                <IconButton label={t("Edit")}>
                  <Pencil className="size-3.5" />
                </IconButton>
                <IconButton label={t("Copy")}>
                  <Copy className="size-3.5" />
                </IconButton>
                <IconButton label={t("Tag")}>
                  <Tag className="size-3.5" />
                </IconButton>
              </Row>
            </Row>
          </Specimen>
          <Specimen name="DeleteButton" note={t("Asks once more in place instead of opening a dialog.")}>
            <Row>
              <DeleteButton onConfirm={() => toast.success(t("Deleted"))} />
              <DeleteButton size="sm" variant="ghost" onConfirm={() => toast.success(t("Deleted"))} />
            </Row>
          </Specimen>
          <Specimen name={["ActionMenu", "InfoDialog"]} note={t("Rare actions in a menu. Help text behind a small info button.")}>
            <Row>
              <ActionMenu
                items={[
                  { label: t("Rename"), icon: <Pencil className="size-3.5" />, onClick: () => toast.success(t("Renamed")) },
                  { label: t("Duplicate"), icon: <Copy className="size-3.5" />, onClick: () => toast.success(t("Duplicated")) },
                  { label: t("Delete"), icon: <Trash2 className="size-3.5" />, danger: true, onClick: () => toast.success(t("Deleted")) },
                ]}
              />
              <InfoDialog title={t("How sync works")}>
                <p>{t("Changes go to your own server and come back on your other devices. Nothing passes through a third party.")}</p>
              </InfoDialog>
            </Row>
          </Specimen>
        </Group>

        <Group id="fields" title={t("Fields")} text={t("Every field has the same height, border and focus. Labels sit above, hints below.")}>
          <Specimen name={["Field", "Input"]} note={t("Field adds the label and an optional hint to any control.")} wide>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("Title")}>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("Office chair")} />
              </Field>
              <Field label={t("Reference")} hint={t("Shown on the receipt")}>
                <Input defaultValue="2026-0412" />
              </Field>
            </div>
          </Specimen>
          <Specimen name="Textarea" note={t("Grows with its content.")}>
            <Field label={t("Note")}>
              <Textarea rows={3} defaultValue={t("Paid in two parts. The second one is due in March.")} />
            </Field>
          </Specimen>
          <Specimen name="AutocompleteInput" note={t("Free text with suggestions. Arrow keys and Enter pick one.")}>
            <Field label={t("City")}>
              <AutocompleteInput
                value={city}
                onChange={setCity}
                suggest={async (q) =>
                  CITIES.filter((c) => c.toLowerCase().startsWith(q.trim().toLowerCase()))
                    .slice(0, 6)
                    .map((c) => ({ key: c, label: c, data: c }))
                }
                onPick={setCity}
              />
            </Field>
          </Specimen>
          <Specimen name="TagInput" note={t("Enter or comma adds a tag, Backspace removes the last one.")}>
            <Field label={t("Tags")}>
              <TagInput value={tags} onChange={setTags} suggestions={["q4", "office", "travel", "later"]} />
            </Field>
          </Specimen>
          <Specimen name="PercentInput" note={t("Numbers right-aligned in the figure font.")}>
            <Field label={t("VAT rate")} className="w-32">
              <PercentInput value={percent} onChange={setPercent} />
            </Field>
          </Specimen>
        </Group>

        <Group id="choices" title={t("Choices")} text={t("Lists, dates and switches. On phones the pickers open as bottom sheets.")}>
          <Specimen name={["Select", "PickSelect"]} note={t("Select takes option children, PickSelect takes a list with icons.")}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t("Category")}>
                <PickSelect value={category} onChange={setCategory} options={CATEGORIES.map((c) => ({ value: c.value, label: c.label, icon: <CategoryDot color={c.color} /> }))} />
              </Field>
              <Field label={t("Repeats")}>
                <Select value={repeat} onChange={(e) => setRepeat(e.target.value)}>
                  <option value="monthly">{t("Monthly")}</option>
                  <option value="quarterly">{t("Quarterly")}</option>
                  <option value="yearly">{t("Yearly")}</option>
                </Select>
              </Field>
            </div>
          </Specimen>
          <Specimen name="CurrencySelect" note={t("The currencies both apps know.")}>
            <Field label={t("Currency")} className="w-32">
              <CurrencySelect value={currency} onChange={(e) => setCurrency(e.target.value)} />
            </Field>
          </Specimen>
          <Specimen name={["DateInput", "TimeInput", "DateTimeInput"]} note={t("Own pickers, the same on every platform.")} wide>
            <div className="grid gap-4 sm:grid-cols-2 @4xl:grid-cols-3">
              <Field label={t("Date")}>
                <DateInput value={date} onChange={setDate} />
              </Field>
              <Field label={t("Time")}>
                <TimeInput value={time} onChange={setTime} />
              </Field>
              <Field label={t("Reminder")} className="sm:col-span-2 @4xl:col-span-1">
                <DateTimeInput value={stamp} onChange={setStamp} />
              </Field>
            </div>
          </Specimen>
          <Specimen name="MultiSelect" note={t("A filter button with a dot once something is picked.")}>
            <Row className="gap-3">
              <MultiSelect value={filter} onChange={setFilter} options={CATEGORIES} label={t("Categories")} icon={<ListFilter className="size-4 touch:size-5" />} />
              <span className="text-xs text-muted">
                {filter.length ? CATEGORIES.filter((c) => filter.includes(c.value)).map((c) => c.label).join(", ") : t("No filter")}
              </span>
            </Row>
          </Specimen>
          <Specimen name="Segmented" note={t("Two to four options that switch a view right away.")}>
            <div className="w-fit">
              <Segmented
                items={[
                  { value: "month", label: t("Month") },
                  { value: "quarter", label: t("Quarter") },
                  { value: "year", label: t("Year") },
                ]}
                value={period}
                onChange={setPeriod}
              />
            </div>
          </Specimen>
          <Specimen name="Toggle" note={t("Settings that apply at once. The hint says what changes.")}>
            <div className="flex flex-col gap-4">
              <Toggle checked={updates} onChange={setUpdates} label={t("Check for updates")} hint={t("Once a day, when the app starts")} />
              <Toggle checked={hideOnStart} onChange={setHideOnStart} label={t("Hide amounts on start")} />
            </div>
          </Specimen>
          <Specimen name="Checkbox" note={t("For lists and bulk selection.")}>
            <div className="flex flex-col gap-2.5">
              {[
                { key: "receipt", label: t("Receipt attached") },
                { key: "billable", label: t("Billable") },
              ].map((c) => (
                <label key={c.key} className="flex w-fit cursor-pointer items-center gap-2.5 text-body">
                  <Checkbox checked={checked.includes(c.key)} onChange={check(c.key)} />
                  {c.label}
                </label>
              ))}
            </div>
          </Specimen>
        </Group>

        <Group id="structure" title={t("Structure")} text={t("Pages are a header, tabs and cards. Nothing more is needed most of the time.")}>
          <Specimen name="Tabs" note={t("Counts in a quiet badge, actions on the right.")} wide>
            <Tabs
              items={[
                { value: "open", label: t("Open"), count: 4 },
                { value: "paid", label: t("Paid"), count: 18 },
                { value: "all", label: t("All") },
              ]}
              value={tab}
              onChange={setTab}
              actions={
                <Button size="sm" icon={<FileDown className="size-3.5" />}>
                  {t("Export")}
                </Button>
              }
            />
          </Specimen>
          <Specimen name="Card" note={t("Title, meta and actions in the header. Rows go straight into the body.")} wide>
            <Card
              title={t("Upcoming")}
              meta={<Badge>{t("{n} items", { n: 3 })}</Badge>}
              actions={
                <Button size="sm" variant="ghost">
                  {t("Show all")}
                </Button>
              }
            >
              <ul className="divide-y divide-line">
                {[
                  { name: t("Rent"), when: t("in 3 days"), cents: -98000, color: "#3F5F9E" },
                  { name: t("Insurance"), when: t("in 9 days"), cents: -4290, color: "#85786D" },
                  { name: t("Salary"), when: t("in 12 days"), cents: 412000, color: "#D3A24A" },
                ].map((r) => (
                  <li key={r.name} className="flex items-center gap-3 px-4 py-2.5 touch:py-3.5">
                    <CategoryDot color={r.color} />
                    <span className="min-w-0 flex-1 truncate text-body">{r.name}</span>
                    <span className="text-xs text-muted">{r.when}</span>
                    <Amount cents={r.cents} className="w-24 text-right" />
                  </li>
                ))}
              </ul>
            </Card>
          </Specimen>
          <Specimen name="Section" note={t("Groups fields inside a form or sheet.")} wide>
            <Section title={t("Payment")} framed>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t("Due on")}>
                  <DateInput value={date} onChange={setDate} />
                </Field>
                <Field label={t("Currency")}>
                  <CurrencySelect value={currency} onChange={(e) => setCurrency(e.target.value)} />
                </Field>
              </div>
            </Section>
          </Specimen>
        </Group>

        <Group id="figures" title={t("Figures")} text={t("Numbers use the figure font and line up. Color only says good, careful or bad.")}>
          <Specimen name="Kpi" note={t("A key number with one line of context. Clickable when it leads somewhere.")} wide>
            <div className="grid gap-3 sm:grid-cols-3">
              <Kpi
                label={t("Balance")}
                value={<AnimatedMoney cents={cents} />}
                sub={<Trend current={cents} previous={1_196_000} />}
                onClick={() => setCents((c) => c + 25_000)}
              />
              <Kpi label={t("Spent this month")} value={<AnimatedMoney cents={318_240} />} sub={<Trend current={318_240} previous={296_100} invert />} />
              <Kpi label={t("Overdue")} value="2" tone="neg" sub={t("Oldest since 14 days")} />
            </div>
          </Specimen>
          <Specimen name={["Amount", "AnimatedMoney"]} note={t("Signed amounts in green when positive. AnimatedMoney counts up to a new value.")}>
            <div className="flex flex-col gap-1.5 text-body">
              {[
                { label: t("Salary"), cents: 412000 },
                { label: t("Groceries"), cents: -8990 },
                { label: t("Refund"), cents: 2450 },
              ].map((r) => (
                <div key={r.label} className="flex items-baseline justify-between gap-4">
                  <span className="text-fg/70">{r.label}</span>
                  <Amount cents={r.cents} />
                </div>
              ))}
            </div>
          </Specimen>
          <Specimen name="Trend" note={t("Change against the previous period. invert for costs, bare for tables.")}>
            <div className="flex flex-col gap-1.5 text-xs">
              <Trend current={5400} previous={4800} />
              <Trend current={5400} previous={4800} invert />
              <Row className="gap-4">
                <Trend current={130} previous={100} bare />
                <Trend current={100} previous={100.4} bare />
                <Trend current={80} previous={100} bare />
                <Trend current={40} previous={0} bare />
              </Row>
            </div>
          </Specimen>
          <Specimen name="Meter" note={t("Progress with grain. ahead shows a forecast in a lighter shade.")}>
            <div className="flex flex-col gap-4">
              {[
                { label: t("Groceries"), value: 64, tone: "pos" as const, text: "320 / 500" },
                { label: t("Weekly hours"), value: 34, ahead: 41, max: 40, tone: "warn" as const, text: "34 / 40 h" },
                { label: t("Travel"), value: 112, tone: "neg" as const, text: "560 / 500" },
              ].map((m) => (
                <div key={m.label} className="flex flex-col gap-1.5">
                  <div className="flex items-baseline justify-between text-xs">
                    <span>{m.label}</span>
                    <span className="tabular text-muted">{m.text}</span>
                  </div>
                  <Meter label={m.label} value={m.value} ahead={m.ahead} max={m.max} tone={m.tone} />
                </div>
              ))}
            </div>
          </Specimen>
          <Specimen name={["Badge", "CategoryBadge"]} note={t("Short states and categories. CategoryBadge tints itself from the category color.")}>
            <div className="flex flex-col gap-3">
              <Row className="gap-1.5">
                <Badge>{t("Draft")}</Badge>
                <Badge tone="info">{t("Sent")}</Badge>
                <Badge tone="pos">{t("Paid")}</Badge>
                <Badge tone="warn">{t("Due soon")}</Badge>
                <Badge tone="neg">{t("Overdue")}</Badge>
              </Row>
              <Row className="gap-1.5">
                {CATEGORIES.map((c) => (
                  <CategoryBadge key={c.value} color={c.color}>
                    {c.label}
                  </CategoryBadge>
                ))}
              </Row>
            </div>
          </Specimen>
          <Specimen name={["Facts", "Fact"]} note={t("Label and value pairs for summaries.")} wide>
            <Facts>
              <Fact label={t("Income")} value={<Amount cents={4_120_000} signed={false} />} />
              <Fact label={t("Expenses")} value={<Amount cents={2_874_300} signed={false} />} />
              <Fact label={t("Saving rate")} value="30 %" />
              <Fact label={t("Months covered")} value="4.6" />
            </Facts>
          </Specimen>
          <Specimen name="CashflowChart" note={t("Income above, expenses below the line, with grain. Hover a month for details.")} wide>
            <CashflowChart months={months} currency="EUR" highlight={(m) => m === months[months.length - 1].month} height={220} />
          </Specimen>
        </Group>

        <Group id="feedback" title={t("Feedback")} text={t("Small things get a toast. Bigger steps get a moment that draws itself.")}>
          <Specimen name="useToast" note={t("Bottom right on desktop, top on phones. Errors stay longer.")}>
            <Row>
              <Button onClick={() => toast.success(t("Saved"))}>{t("Success")}</Button>
              <Button onClick={() => toast.warn(t("Bank connection expires in 5 days"))}>{t("Warning")}</Button>
              <Button onClick={() => toast.error(t("Server not reachable. Check the address in the settings."))}>{t("Error")}</Button>
            </Row>
          </Specimen>
          <Specimen name="useMoment" note={t("A full-screen moment. run shows it while work happens and swaps when it is done.")}>
            <Row>
              <Button onClick={() => void moment.show({ title: t("All caught up"), detail: t("Nothing left to review") })}>{t("Show")}</Button>
              <Button onClick={() => void moment.show({ kind: "export", title: t("Export ready"), amount: { cents: 1_284_350, currency: "EUR" } })}>{t("With amount")}</Button>
              <Button
                onClick={() =>
                  void moment.run(
                    { title: t("Saving"), icon: Note },
                    () => new Promise((resolve) => setTimeout(resolve, 1200)),
                    () => ({ title: t("Saved"), icon: Note }),
                  )
                }
              >
                {t("With work")}
              </Button>
            </Row>
          </Specimen>
          <Specimen name="ErrorNote" note={t("Inline errors name the problem and the way out.")} wide>
            <ErrorNote message={t("The file could not be read. Export it again as CSV and try once more.")} />
          </Specimen>
          <Specimen name="Empty" note={t("What is missing and the one action that fixes it.")}>
            <Card>
              <Empty icon={<Tag className="size-5" />} title={t("No tags yet")} text={t("Tags group entries across categories.")} action={<Button icon={<Plus className="size-3.5" />}>{t("New tag")}</Button>} />
            </Card>
          </Specimen>
          <Specimen name={["Skeleton", "Placeholder"]} note={t("Shown while data loads, in the shape of what comes.")}>
            <div className="flex flex-col gap-3">
              <Card>
                <Skeleton rows={3} />
              </Card>
              <p className="text-body text-fg/70">
                {t("Balance")} <Placeholder className="w-20" />
              </p>
            </div>
          </Specimen>
        </Group>

        <Group id="overlays" title={t("Overlays")} text={t("Dialogs for short questions, sheets for longer edits. Both become bottom sheets on phones.")}>
          <Specimen name="Dialog" note={t("Centered, for one short task. Escape and the back button close it.")}>
            <Button onClick={() => setDialog(true)}>{t("Open dialog")}</Button>
          </Specimen>
          <Specimen name="Sheet" note={t("Slides in from the right. Room for a whole form.")}>
            <Button onClick={() => setSheet(true)}>{t("Open sheet")}</Button>
          </Specimen>
          <Specimen name="CommandPalette" note={t("Search and actions behind one shortcut. The app passes items and an optional search.")}>
            <Button icon={<Search className="size-3.5" />} onClick={() => setPalette(true)}>
              {t("Open palette")}
            </Button>
          </Specimen>
          <Specimen name="ThemePicker" note={t("Light, dark or the system setting. Also in the settings.")}>
            <ThemePicker />
          </Specimen>
        </Group>
      </div>

      <Dialog
        open={dialog}
        onClose={() => setDialog(false)}
        title={t("Rename category")}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDialog(false)}>
              {t("Cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                setDialog(false);
                toast.success(t("Renamed"));
              }}
            >
              {t("Save")}
            </Button>
          </>
        }
      >
        <Field label={t("Name")}>
          <Input autoFocus defaultValue={t("Groceries")} />
        </Field>
      </Dialog>

      <Sheet
        open={sheet}
        onClose={() => setSheet(false)}
        title={t("Edit entry")}
        footer={
          <>
            <DeleteButton onConfirm={() => setSheet(false)} />
            <span className="flex-1" />
            <Button variant="primary" onClick={() => setSheet(false)}>
              {t("Save")}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-5">
          <Field label={t("Title")}>
            <Input defaultValue={t("Office chair")} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("Date")}>
              <DateInput value={date} onChange={setDate} />
            </Field>
            <Field label={t("Category")}>
              <PickSelect value={category} onChange={setCategory} options={CATEGORIES.map((c) => ({ value: c.value, label: c.label, icon: <CategoryDot color={c.color} /> }))} />
            </Field>
          </div>
          <Field label={t("Tags")}>
            <TagInput value={tags} onChange={setTags} />
          </Field>
          <Field label={t("Note")}>
            <Textarea rows={4} />
          </Field>
        </div>
      </Sheet>

      <CommandPalette open={palette} onClose={() => setPalette(false)} items={paletteItems} />
    </div>
  );
}
