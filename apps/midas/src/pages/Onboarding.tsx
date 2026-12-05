import { useEffect, useState } from "react";
import { Banknote, Bitcoin, Car, ChartCandlestick, CreditCard, HandCoins, House, PiggyBank, Plus, Wallet, X, type LucideIcon } from "lucide-react";
import { errorMessage, parseMoney, todayIso, useQuery, t, dataChanged, useDataChanged, useSteps, AnimatedMoney, AppearanceCard, AppLockCard, Badge, Button, Card, cx, Field, IconButton, Input, OnboardingDone, OnboardingScreen, OnboardingWelcome, UpdatesCard, useToast } from "@mid/ui";
import { iban as formatIban } from "../lib/iban";
import { IbanInput } from "../components/IbanInput";
import { api, type Account, type AccountKind, type BankHit } from "../lib/api";
import { ACCOUNT_KINDS, COLORS, valuedByHand } from "../lib/labels";
import { useApp } from "../lib/nav";
import { queries } from "../lib/queries";
import { BankLink, BankSyncHost, blzOf } from "../components/BankSync";
import { WealthfolioCard } from "../components/Wealthfolio";
import { GeneralCard } from "./Settings";
import { Mark } from "../components/Mark";

type Step = "welcome" | "kinds" | "accounts" | "bank" | "wealthfolio" | "personal" | "done";

const ICONS: Record<AccountKind, LucideIcon> = {
  checking: Wallet,
  savings: PiggyBank,
  credit_card: CreditCard,
  cash: Banknote,
  depot: ChartCandlestick,
  crypto: Bitcoin,
  property: House,
  vehicle: Car,
  loan: HandCoins,
  other: Wallet,
};

const ORDER: AccountKind[] = ["checking", "savings", "credit_card", "cash", "depot", "crypto", "property", "vehicle", "loan"];

const withIban = (kind: AccountKind) => kind === "checking" || kind === "savings";
const withBalance = (kind: AccountKind) => kind === "checking" || kind === "savings" || kind === "credit_card" || kind === "cash";

interface Draft {
  key: number;
  id: string | null;
  valuation: string | null;
  kind: AccountKind;
  name: string;
  institution: string;
  iban: string;
  amount: string;
  color: string;
}

let nextKey = 0;

function draftFor(kind: AccountKind, nth: number, colorIndex: number): Draft {
  return {
    key: ++nextKey,
    id: null,
    valuation: null,
    kind,
    name: nth > 1 ? `${ACCOUNT_KINDS[kind]} ${nth}` : ACCOUNT_KINDS[kind],
    institution: "",
    iban: "",
    amount: "",
    color: COLORS[(colorIndex * 5) % COLORS.length],
  };
}

function draftCents(d: Draft): number {
  const cents = parseMoney(d.amount) ?? 0;
  if (d.kind === "loan") return -Math.abs(cents);
  if (valuedByHand(d.kind)) return Math.abs(cents);
  return withBalance(d.kind) ? cents : 0;
}

function Tally({ cents }: { cents: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3 md:flex-col md:items-start md:gap-0.5">
      <span className="text-xs text-muted">{t("Starting net worth")}</span>
      <AnimatedMoney cents={cents} className="tabular text-title font-semibold tracking-tight md:text-[22px]" />
    </div>
  );
}

function KindTile({ kind, selected, onToggle }: { kind: AccountKind; selected: boolean; onToggle: () => void }) {
  const Icon = ICONS[kind];
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onToggle}
      className={cx(
        "flex aspect-square flex-col items-center justify-center gap-3 rounded-[10px] border bg-panel p-3 text-center transition-colors duration-150 md:aspect-[3/2]",
        selected ? "border-fg" : "border-line hover:border-fg/30",
      )}
    >
      <span className={cx("flex size-12 items-center justify-center rounded-full transition-colors md:size-14", selected ? "primary text-accent-fg" : "bg-subtle text-fg")}>
        <Icon className="size-6 md:size-7" strokeWidth={1.5} />
      </span>
      <span className={cx("text-xs leading-tight md:text-body", selected && "font-medium")}>{ACCOUNT_KINDS[kind]}</span>
    </button>
  );
}

function DraftCard({ draft, onChange, onRemove }: { draft: Draft; onChange: (update: (d: Draft) => Draft) => void; onRemove: () => void }) {
  const [bank, setBank] = useState<BankHit | null>(null);
  const blz = withIban(draft.kind) ? blzOf(draft.iban) : null;
  const Icon = ICONS[draft.kind];
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => onChange((d) => ({ ...d, [key]: value }));

  useEffect(() => {
    setBank(null);
    if (!blz) return;
    let live = true;
    api
      .fintsBanks(blz)
      .then((hits) => {
        const hit = hits.find((h) => h.blz === blz) ?? null;
        if (!live) return;
        setBank(hit);
        if (hit) onChange((d) => (d.institution ? d : { ...d, institution: hit.name }));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [blz]);

  const amountLabel = draft.kind === "loan" ? t("Outstanding debt") : valuedByHand(draft.kind) ? t("Value") : t("Opening balance");
  const hasAmount = withBalance(draft.kind) || valuedByHand(draft.kind);

  return (
    <section className="surface rounded-[10px] border border-line bg-panel">
      <header className="flex items-center gap-3 border-b border-line py-2 pr-2 pl-4">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md" style={{ background: `${draft.color}1f`, color: draft.color }}>
          <Icon className="size-4" strokeWidth={1.75} />
        </span>
        <input
          aria-label={t("Name")}
          value={draft.name}
          onChange={(e) => set("name", e.target.value)}
          className="h-8 min-w-0 flex-1 rounded-md bg-transparent px-1.5 text-body font-medium outline-none hover:bg-hover focus:bg-hover touch:h-10"
        />
        {draft.id ? (
          <Badge tone="pos" className="mr-2">
            {t("Saved")}
          </Badge>
        ) : (
          <IconButton label={t("Remove")} onClick={onRemove}>
            <X className="size-4" />
          </IconButton>
        )}
      </header>
      <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2">
        {withIban(draft.kind) && (
          <Field label="IBAN" className="sm:col-span-2">
            <IbanInput className={cx(bank && "border-pos!")} value={draft.iban} onChange={(v) => set("iban", v)} placeholder="DE00 0000 0000 0000 0000 00" />
          </Field>
        )}
        {draft.kind !== "cash" && (
          <Field label={t("Bank or provider")} className={cx(!hasAmount && "sm:col-span-2")}>
            <Input value={draft.institution} onChange={(e) => set("institution", e.target.value)} />
          </Field>
        )}
        {hasAmount && (
          <Field label={amountLabel} className={cx(draft.kind === "cash" && "sm:col-span-2")}>
            <Input inputMode="decimal" value={draft.amount} onChange={(e) => set("amount", e.target.value)} placeholder="0,00" className="tabular" />
          </Field>
        )}
      </div>
    </section>
  );
}

export default function Onboarding() {
  const toast = useToast();
  const { settings, updateSettings } = useApp();
  const { step, dir, go, back } = useSteps<Step>("welcome");
  const [kinds, setKinds] = useState<AccountKind[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [fints, setFints] = useState(false);
  const [busy, setBusy] = useState(false);
  const [banks, setBanks] = useState(0);
  const [wealthfolio, setWealthfolio] = useState(false);
  const accounts = useQuery(queries.accounts());
  const worth = useQuery(queries.netWorth());
  useDataChanged(accounts.reload);
  useDataChanged(worth.reload);

  const known: Account[] = accounts.data ?? [];
  const saved = new Set(drafts.map((d) => d.id).filter(Boolean));
  const earlier = known.filter((a) => !saved.has(a.id));
  const bankable = known.filter((a) => withIban(a.kind) && blzOf(a.iban));
  const typed = earlier.filter((a) => a.in_net_worth).reduce((sum, a) => sum + a.balance_cents, 0) + drafts.reduce((sum, d) => sum + draftCents(d), 0);
  const total = step === "accounts" ? typed : (worth.data?.total_cents ?? typed);

  useEffect(() => {
    api
      .fintsAvailable()
      .then(setFints)
      .catch(() => setFints(false));
  }, []);

  const refreshLinks = () => {
    api
      .bankConnections()
      .then((list) => setBanks(list.length))
      .catch(() => {});
    api
      .wealthfolioInfo()
      .then((info) => setWealthfolio(Object.keys(info.links).length > 0))
      .catch(() => {});
  };
  useEffect(refreshLinks, []);
  useDataChanged(refreshLinks);

  const path: Step[] = ["kinds", "accounts", ...(fints && bankable.length ? (["bank"] as const) : []), "wealthfolio", "personal"];
  const index = path.indexOf(step);
  const progress = index >= 0 ? { index, total: path.length } : undefined;

  const forward = () => go(path[index + 1] ?? "done");

  const finish = async () => {
    setBusy(true);
    if (await updateSettings({ onboarded: true })) return dataChanged();
    setBusy(false);
    if (step === "done") back();
  };

  const toggleKind = (kind: AccountKind) => setKinds((list) => (list.includes(kind) ? list.filter((k) => k !== kind) : [...list, kind]));

  const toAccounts = () => {
    setDrafts((current) => {
      const kept = current.filter((d) => d.id || kinds.includes(d.kind));
      const added = kinds.filter((k) => !kept.some((d) => d.kind === k)).map((k, i) => draftFor(k, 1, known.length + kept.length + i));
      return [...kept, ...added].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
    });
    go("accounts");
  };

  const addDraft = (kind: AccountKind) =>
    setDrafts((list) => {
      const nth = list.filter((d) => d.kind === kind).length + 1;
      const draft = draftFor(kind, nth, known.length + list.length);
      const at = list.map((d) => d.kind).lastIndexOf(kind) + 1;
      return [...list.slice(0, at), draft, ...list.slice(at)];
    });

  const saveDrafts = async () => {
    setBusy(true);
    const stored = new Map<number, Pick<Draft, "id" | "valuation">>();
    try {
      for (const d of drafts) {
        const handValued = valuedByHand(d.kind);
        const cents = parseMoney(d.amount);
        const id = await api.saveAccount({
          id: d.id,
          name: d.name.trim() || ACCOUNT_KINDS[d.kind],
          kind: d.kind,
          institution: d.institution.trim() || null,
          iban: withIban(d.kind) ? d.iban || null : null,
          currency: "EUR",
          opening_balance_cents: handValued ? 0 : (cents ?? 0),
          color: d.color,
          in_net_worth: true,
          archived: false,
        });
        stored.set(d.key, { id, valuation: d.valuation });
        if (handValued && cents !== null) {
          const valuation = await api.saveValuation({ id: d.valuation, account_id: id, date: todayIso(), value_cents: Math.abs(cents), note: null });
          stored.set(d.key, { id, valuation });
        }
      }
      setDrafts((list) => list.map((d) => ({ ...d, ...stored.get(d.key) })));
      dataChanged();
      const fresh = (await accounts.reload()) ?? known;
      const fetchable = fints && fresh.some((a) => withIban(a.kind) && blzOf(a.iban));
      go(fetchable ? "bank" : "wealthfolio");
    } catch (e) {
      setDrafts((list) => list.map((d) => ({ ...d, ...stored.get(d.key) })));
      if (stored.size) dataChanged();
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const unsaved = drafts.filter((d) => !d.id).length;
  const tally = known.length > 0 || drafts.length > 0 ? <Tally cents={total} /> : undefined;

  if (step === "welcome")
    return (
      <OnboardingWelcome
        mark={<Mark className="size-16 overflow-visible" />}
        name="Midas"
        onStart={() => go("kinds")}
        onSkip={finish}
        onLanguage={(language) => void updateSettings({ language })}
        busy={busy}
      />
    );

  if (step === "kinds")
    return (
      <OnboardingScreen
        step={step}
        dir={dir}
        progress={progress}
        onBack={back}
        title={t("What do you have?")}
        text={t("Pick everything that applies. You can add the rest later.")}
        aside={tally}
        actions={
          kinds.length ? (
            <Button variant="primary" className="w-full" onClick={toAccounts}>
              {t("Continue with {n}", { n: kinds.length })}
            </Button>
          ) : (
            <Button className="w-full" onClick={() => go("wealthfolio")}>
              {t("Skip")}
            </Button>
          )
        }
      >
        <div className="grid grid-cols-3 gap-3">
          {ORDER.map((kind) => (
            <KindTile key={kind} kind={kind} selected={kinds.includes(kind)} onToggle={() => toggleKind(kind)} />
          ))}
        </div>
      </OnboardingScreen>
    );

  if (step === "accounts")
    return (
      <OnboardingScreen
        step={step}
        dir={dir}
        progress={progress}
        onBack={back}
        title={t("Your accounts")}
        text={t("Only the name is required. Fill in what you know now.")}
        aside={tally}
        actions={
          <Button variant="primary" className="w-full" loading={busy} onClick={saveDrafts}>
            {unsaved === 0 ? t("Continue") : unsaved === 1 ? t("Create 1 account") : t("Create {n} accounts", { n: unsaved })}
          </Button>
        }
      >
        {earlier.length > 0 && (
          <Card title={t("Already in Midas")}>
            <ul className="divide-y divide-line">
              {earlier.map((a) => {
                const Icon = ICONS[a.kind];
                return (
                  <li key={a.id} className="flex items-center gap-3 px-4 py-2.5 text-body">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-md" style={{ background: `${a.color}1f`, color: a.color }}>
                      <Icon className="size-4" strokeWidth={1.75} />
                    </span>
                    <span className="min-w-0 flex-1 truncate">{a.name}</span>
                    <span className="tabular text-muted">
                      <AnimatedMoney cents={a.balance_cents} currency={a.currency} />
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}
        {drafts.map((d, i) => (
          <div key={d.key} className="flex flex-col gap-1.5">
            <DraftCard
              draft={d}
              onChange={(update) => setDrafts((list) => list.map((x) => (x.key === d.key ? update(x) : x)))}
              onRemove={() => setDrafts((list) => list.filter((x) => x.key !== d.key))}
            />
            {drafts[i + 1]?.kind !== d.kind && (
              <Button variant="ghost" size="sm" className="self-start text-muted" icon={<Plus className="size-3.5" />} onClick={() => addDraft(d.kind)}>
                {t("Add {kind}", { kind: ACCOUNT_KINDS[d.kind] })}
              </Button>
            )}
          </div>
        ))}
      </OnboardingScreen>
    );

  if (step === "bank")
    return (
      <OnboardingScreen
        step={step}
        dir={dir}
        progress={progress}
        onBack={back}
        title={t("Connect your bank")}
        text={t("Midas fetches new bookings over FinTS directly from your bank, without a third party in between.")}
        aside={tally}
        actions={
          <Button variant={banks ? "primary" : "secondary"} className="w-full" onClick={forward}>
            {banks ? t("Continue") : t("Skip")}
          </Button>
        }
      >
        {bankable.map((a) => (
          <Card key={a.id} title={a.name} actions={<span className="tabular shrink-0 text-xs text-muted max-sm:hidden">{formatIban(a.iban ?? "")}</span>}>
            <div className="p-4">
              <BankLink accountId={a.id} iban={a.iban} />
            </div>
          </Card>
        ))}
        <p className="px-1 text-xs text-muted">{t("Other banks can be imported as CSV later under +.")}</p>
        <BankSyncHost />
      </OnboardingScreen>
    );

  if (step === "wealthfolio")
    return (
      <OnboardingScreen
        step={step}
        dir={dir}
        progress={progress}
        onBack={back}
        title={t("Connect depots and savings")}
        text={t("If you use Wealthfolio, Midas fetches depots, savings plans and their daily values from there. Otherwise skip this step.")}
        aside={tally}
        actions={
          <Button variant={wealthfolio ? "primary" : "secondary"} className="w-full" onClick={forward}>
            {wealthfolio ? t("Continue") : t("Skip")}
          </Button>
        }
      >
        <WealthfolioCard />
      </OnboardingScreen>
    );

  if (step === "personal")
    return (
      <OnboardingScreen
        step={step}
        dir={dir}
        progress={progress}
        onBack={back}
        title={t("A few settings")}
        text={t("Theme, app lock and updates. You can change all of it later in Settings.")}
        aside={tally}
        actions={
          <Button variant="primary" className="w-full" onClick={forward}>
            {t("Continue")}
          </Button>
        }
      >
        <AppearanceCard onboarding />
        <GeneralCard />
        <AppLockCard />
        <UpdatesCard checkUpdates={settings.check_updates} onCheckUpdates={(v) => void updateSettings({ check_updates: v })} />
      </OnboardingScreen>
    );

  return (
    <OnboardingDone title={t("Ready to go")} onDone={finish}>
      {known.length > 0 && (
        <div className="flex flex-col items-center gap-1">
          <span className="text-xs text-muted">{t("Starting net worth")}</span>
          <AnimatedMoney cents={total} duration={1200} className="tabular text-[38px] leading-none font-semibold tracking-tight" />
        </div>
      )}
    </OnboardingDone>
  );
}
