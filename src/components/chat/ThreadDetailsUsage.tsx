import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
  type UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitAccount,
  type LimitPace,
  type LimitPool,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  sortUsageWindows,
} from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import { useId, useState, type ReactNode } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { useEnvironmentScope } from "../../state/session";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { UsageAccessDialog } from "../usage/UsageAccessDialog";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ThreadDetailsSection } from "./ThreadDetailsSection";

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

const DAY_MS = 24 * 60 * 60 * 1_000;

export interface ThreadDetailsUsageInput {
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
  readonly contextWindow: ContextWindowSnapshot | null;
}

export type UsageTone = "error" | "warning" | null;

function limitTone(left: number, pace: LimitPace | null = null): UsageTone {
  if (left <= 10) return "error";
  if (left <= 22 || (pace === "ahead" && left <= 45)) return "warning";
  return null;
}

function driverFamilyName(driver: ServerProvider["driver"]): string {
  const raw = providerClients.get(driver)?.label ?? String(driver);
  return raw.replace(/\s+Code$/i, "");
}

function normalizeBucketName(raw: string): string {
  return raw
    .trim()
    .replace(/\s+Models?$/i, "")
    .replace(/\s+and\s+/gi, " / ");
}

function shortWindowTag(window: Pick<ServerProviderUsageWindow, "kind" | "label">): string {
  const separator = window.label.indexOf(" · ");
  const suffix = (separator > 0 ? window.label.slice(separator + 3) : window.label).trim();
  if (window.kind === "session" || /5-?hour|session/i.test(suffix)) return "5h";
  if (window.kind === "weekly" || /week/i.test(suffix)) return "7d";
  if (window.kind === "monthly" || /month/i.test(suffix)) return "30d";
  if (/other|api/i.test(suffix)) return "API";
  return suffix.length > 6 ? suffix.slice(0, 6) : suffix;
}

function windowsSignature(windows: readonly ServerProviderUsageWindow[]): string {
  return windows
    .map((w) => `${w.id}:${Math.round(w.usedPercent)}:${w.resetsAt ?? ""}`)
    .sort()
    .join("|");
}

/** Deduplicate hub accounts that mirror an already signed-in local instance with identical windows. */
function dedupePoolAccounts(accounts: readonly LimitAccount[]): readonly LimitAccount[] {
  if (accounts.length <= 1) return accounts;
  const nativeSigs = new Set(
    accounts
      .filter((a) => a.environments.length > 0 && a.limits.windows.length > 0)
      .map((a) => windowsSignature(a.limits.windows)),
  );
  return accounts.filter(
    (a) =>
      a.environments.length > 0 ||
      a.limits.windows.length === 0 ||
      !nativeSigs.has(windowsSignature(a.limits.windows)),
  );
}

interface QuotaGaugeItem {
  readonly key: string;
  readonly tag: string;
  readonly window: ServerProviderUsageWindow;
}

interface QuotaBucketRow {
  readonly key: string;
  readonly subTitle: string | null;
  readonly plan: string | null;
  readonly sourceLabel: string | null;
  readonly earliestResetAt: number | null;
  readonly earliestResetIso: string | null;
  readonly items: readonly QuotaGaugeItem[];
}

function accountSubName(
  account: LimitAccount,
  familyName: string,
  totalAccounts: number,
  index: number,
): string {
  const custom = account.displayName?.trim() ?? "";
  if (custom) {
    const stripped = custom
      .replace(new RegExp(`^${familyName}\\s*[-·:]?\\s*`, "i"), "")
      .replace(/\s*\(CLIProxyAPI\)\s*/i, "")
      .trim();
    if (stripped && stripped.toLowerCase() !== familyName.toLowerCase()) return stripped;
  }
  if (totalAccounts <= 1) return "";
  if (account.email) {
    const local = account.email.split("@")[0]?.trim();
    if (local) return local.length > 14 ? `${local.slice(0, 13)}…` : local;
  }
  if (account.plan) return account.plan;
  if (account.sourceLabel) return account.sourceLabel;
  return `#${index + 1}`;
}

function buildPoolBucketRows(
  pool: LimitPool,
  familyName: string,
  now: number,
): readonly QuotaBucketRow[] {
  const accounts = dedupePoolAccounts(pool.accounts);
  const rows: QuotaBucketRow[] = [];

  accounts.forEach((account, accountIdx) => {
    const ordered = sortUsageWindows(account.driver, account.limits.windows);
    if (ordered.length === 0) return;

    const groups = new Map<string, ServerProviderUsageWindow[]>();
    for (const win of ordered) {
      const sep = win.label.indexOf(" · ");
      const bucket = sep > 0 ? normalizeBucketName(win.label.slice(0, sep)) : "";
      const existing = groups.get(bucket);
      if (existing) existing.push(win);
      else groups.set(bucket, [win]);
    }

    const acctName = accountSubName(account, familyName, accounts.length, accountIdx);
    for (const [bucket, bucketWindows] of groups) {
      const parts = [acctName, bucket].filter((part) => part.length > 0);
      const subTitle = parts.length > 0 ? parts.join(" · ") : null;

      let earliestResetAt: number | null = null;
      let earliestResetIso: string | null = null;
      for (const win of bucketWindows) {
        if (!win.resetsAt) continue;
        const parsed = Date.parse(win.resetsAt);
        if (parsed > now && (earliestResetAt === null || parsed < earliestResetAt)) {
          earliestResetAt = parsed;
          earliestResetIso = win.resetsAt;
        }
      }

      rows.push({
        key: `${account.key}:${bucket}`,
        subTitle,
        plan: account.plan?.trim() || null,
        sourceLabel: account.sourceLabel,
        earliestResetAt,
        earliestResetIso,
        items: bucketWindows.map((win) => ({
          key: `${account.key}:${win.id}`,
          tag: shortWindowTag(win),
          window: win,
        })),
      });
    }
  });

  return rows;
}

/** Unified all-providers quota matrix: zero chips, every active pool & model bucket visible at once. */
export function ThreadDetailsUsage({
  environmentId,
  providerInstanceId,
  providers,
  sources,
}: Omit<ThreadDetailsUsageInput, "contextWindow" | "model"> & {
  readonly environmentId: EnvironmentId;
  readonly model?: string | null;
}) {
  const gt = useGT();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);

  const presentations = new Map([
    [
      environmentId,
      {
        entry: { target: { label: "" } },
        serverConfig: { providers, usageLimitSources: sources },
      },
    ],
  ]);

  const accounts = collectLimitAccounts(presentations);
  const rawPools = collectLimitPools(accounts, now);
  const httpSources = collectHttpQuotaSources(presentations);

  const activeProvider = providers.find((entry) => entry.instanceId === providerInstanceId);
  const activeDriver = activeProvider?.driver ?? null;

  const pools = [...rawPools].sort((left, right) => {
    const leftActive = left.driver === activeDriver ? 0 : 1;
    const rightActive = right.driver === activeDriver ? 0 : 1;
    return leftActive - rightActive;
  });

  const poolDrivers = new Set(pools.map((p) => p.driver));
  const accessPrompts = providers.filter(
    (p) =>
      p.enabled && p.installed && p.usageLimits?.needsUsageAccess && !poolDrivers.has(p.driver),
  );

  const httpAccounts = httpSources.flatMap((source) =>
    (source.quotaAccounts ?? []).map((acct) => ({
      key: `${source.key}:${acct.id}`,
      label: acct.label,
      windows: acct.windows,
    })),
  );

  if (pools.length === 0 && httpAccounts.length === 0 && accessPrompts.length === 0) {
    return null;
  }

  return (
    <ThreadDetailsSection
      headingId="thread-details-usage-heading"
      title={gt`Usage limits`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="flex flex-col gap-2.5 px-1.5 py-0.5">
        {pools.map((pool, idx) => (
          <PoolMatrixBlock
            key={pool.driver}
            pool={pool}
            isActive={pool.driver === activeDriver}
            separated={idx > 0}
            now={now}
          />
        ))}

        {httpAccounts.map((acct, idx) => (
          <HttpQuotaBlock
            key={acct.key}
            label={acct.label}
            windows={acct.windows}
            separated={pools.length > 0 || idx > 0}
            now={now}
          />
        ))}

        {accessPrompts.map((provider) => (
          <UsageAccessRow
            key={provider.instanceId}
            environmentId={environmentId}
            instanceId={provider.instanceId}
            providers={providers}
          />
        ))}
      </div>
    </ThreadDetailsSection>
  );
}

function PoolMatrixBlock({
  pool,
  isActive,
  separated,
  now,
}: {
  readonly pool: LimitPool;
  readonly isActive: boolean;
  readonly separated: boolean;
  readonly now: number;
}) {
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const familyName = driverFamilyName(pool.driver);
  const rows = buildPoolBucketRows(pool, familyName, now);
  if (rows.length === 0) return null;

  const uniqueAccounts = dedupePoolAccounts(pool.accounts);
  const singleInlineRow = rows.length === 1 && rows[0]!.subTitle === null ? rows[0]! : null;
  const poolPrimary = uniqueAccounts.length > 1 ? displayLimitWindows(pool)[0] : undefined;
  const poolUsed = poolPrimary ? Math.round(100 - poolPrimary.remainingPercent) : null;

  const formatReset = (at: number | null, iso: string | null) => {
    if (at === null || iso === null || at <= now) return null;
    const delta = at - now;
    return delta <= DAY_MS
      ? formatDuration(delta, m)
      : formatUpcomingTimestamp(iso, timestampFormat, now, undefined, m);
  };

  const headerReset = singleInlineRow
    ? formatReset(singleInlineRow.earliestResetAt, singleInlineRow.earliestResetIso)
    : null;

  return (
    <div className={cn("flex flex-col gap-1.5", separated && "border-t border-border/45 pt-2")}>
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <ProviderInstanceIcon
            driverKind={pool.driver}
            displayName={familyName}
            accentColor={uniqueAccounts.length === 1 ? uniqueAccounts[0]?.accentColor : undefined}
            size="compact"
            iconClassName="size-3.5"
          />
          <span className="truncate text-xs font-semibold tracking-tight text-foreground">
            {familyName}
          </span>
          {isActive ? (
            <span className="size-1.5 shrink-0 rounded-full bg-success" aria-hidden />
          ) : null}
          {uniqueAccounts.length > 1 ? (
            <span className="shrink-0 rounded bg-secondary/80 px-1.5 py-px text-3xs font-medium text-muted-foreground tabular-nums">
              {poolUsed !== null
                ? `×${uniqueAccounts.length} · ${poolUsed}%`
                : `×${uniqueAccounts.length}`}
            </span>
          ) : singleInlineRow?.plan ? (
            <span className="truncate rounded bg-secondary/70 px-1.5 py-px text-3xs font-medium text-muted-foreground">
              {singleInlineRow.plan}
            </span>
          ) : null}
        </div>

        {headerReset ? (
          <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
            {`↻ ${headerReset}`}
          </span>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        {rows.map((row) => {
          const rowReset =
            row.subTitle !== null ? formatReset(row.earliestResetAt, row.earliestResetIso) : null;
          return (
            <div key={row.key} className="flex flex-col gap-0.5 px-1">
              {row.subTitle !== null ? (
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-2xs font-medium text-foreground/80">
                      {row.subTitle}
                    </span>
                    {row.plan ? (
                      <span className="shrink-0 text-3xs text-muted-foreground/80">{row.plan}</span>
                    ) : null}
                  </div>
                  {rowReset ? (
                    <span className="shrink-0 text-3xs text-muted-foreground tabular-nums">
                      {`↻ ${rowReset}`}
                    </span>
                  ) : null}
                </div>
              ) : null}

              <div
                className={cn(
                  "grid gap-x-2.5 gap-y-1",
                  row.items.length === 1 ? "grid-cols-1" : "grid-cols-2",
                )}
              >
                {row.items.map((item) => (
                  <CompactWindowGauge
                    key={item.key}
                    tag={item.tag}
                    contextTitle={row.subTitle ? `${familyName} · ${row.subTitle}` : familyName}
                    plan={row.plan}
                    sourceLabel={row.sourceLabel}
                    window={item.window}
                    now={now}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function HttpQuotaBlock({
  label,
  windows,
  separated,
  now,
}: {
  readonly label: string;
  readonly windows: readonly ServerProviderUsageWindow[];
  readonly separated: boolean;
  readonly now: number;
}) {
  if (windows.length === 0) return null;
  return (
    <div className={cn("flex flex-col gap-1 px-1", separated && "border-t border-border/45 pt-2")}>
      <span className="truncate text-xs font-semibold text-foreground">{label}</span>
      <div
        className={cn(
          "grid gap-x-2.5 gap-y-1",
          windows.length === 1 ? "grid-cols-1" : "grid-cols-2",
        )}
      >
        {windows.map((win) => (
          <CompactWindowGauge
            key={win.id}
            tag={shortWindowTag(win)}
            contextTitle={label}
            plan={null}
            sourceLabel={null}
            window={win}
            now={now}
          />
        ))}
      </div>
    </div>
  );
}

function CompactWindowGauge({
  tag,
  contextTitle,
  plan,
  sourceLabel,
  window,
  now,
}: {
  readonly tag: string;
  readonly contextTitle: string;
  readonly plan: string | null;
  readonly sourceLabel: string | null;
  readonly window: ServerProviderUsageWindow;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const left = remainingPercent(window);
  const used = Math.round(Math.max(0, Math.min(100, 100 - left)));
  const pace = paceOf(window, now);
  const timeLeft = paceRemainingPercent(window, now);
  const elapsedTick =
    timeLeft === null ? null : Math.round(Math.max(0, Math.min(100, 100 - timeLeft)));
  const tone = limitTone(left, pace);
  const resetsAt = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;

  const details = [
    pace && timeLeft !== null
      ? `${m(PACE_LABEL[pace])} · ${gt`${{ timeLeft }}% of the window left`}`
      : null,
    window.resetsAt && resetsAt > now
      ? gt`Resets in ${{ duration: formatDuration(resetsAt - now, m) }} · ${{ time: formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m) }}`
      : null,
    plan ? `${plan}${sourceLabel ? ` · ${sourceLabel}` : ""}` : sourceLabel,
  ].filter((item): item is string => Boolean(item));

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/usage"
            aria-label={`${contextTitle} ${window.label}: ${used}%`}
            className="group flex h-5 min-w-0 items-center gap-1.5 rounded-md px-1 -mx-1 outline-none transition-colors hover:bg-black/[0.04] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:hover:bg-white/[0.08]"
          />
        }
      >
        <span className="w-4 shrink-0 text-2xs font-medium text-muted-foreground group-hover:text-foreground">
          {tag}
        </span>

        <span className="relative h-1.5 min-w-6 flex-1 rounded-full bg-muted-foreground/20 dark:bg-white/12">
          {used > 0 ? (
            <span
              className={cn(
                "absolute inset-y-0 left-0 rounded-full transition-[width] duration-200",
                tone === "error"
                  ? "bg-error"
                  : tone === "warning"
                    ? "bg-warning"
                    : "bg-foreground/85",
              )}
              style={{ width: `max(${used}%, 4px)` }}
            />
          ) : null}
          {elapsedTick !== null ? (
            <span
              aria-hidden
              className="absolute -top-[2.5px] h-[11px] w-[1.5px] -translate-x-1/2 rounded-full bg-foreground/80"
              style={{ left: `clamp(1px, ${elapsedTick}%, calc(100% - 1px))` }}
            />
          ) : null}
        </span>

        <span
          className={cn(
            "w-7 shrink-0 text-end text-2xs font-semibold tabular-nums",
            tone === "error"
              ? "text-error-foreground"
              : tone === "warning"
                ? "text-warning-foreground"
                : used === 0
                  ? "text-muted-foreground/65"
                  : "text-foreground/90",
          )}
        >
          {`${used}%`}
        </span>
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={16}>
        <div className="flex flex-col gap-0.5">
          <span className="font-medium text-foreground">
            {`${gt`${{ label: `${contextTitle} · ${tag}` }}: ${{ used }}% used`} (${gt`${{ left }}% left`})`}
          </span>
          {details.map((detail) => (
            <span key={detail} className="text-muted-foreground">
              {detail}
            </span>
          ))}
          <span className="text-muted-foreground">{gt`Open usage`}</span>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

/** Limits that need T3 to read the agent's sign-in, which the user has not allowed yet. */
function UsageAccessRow({
  environmentId,
  instanceId,
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly providers: readonly ServerProvider[];
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const canAnswer = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const provider = providers.find((entry) => entry.instanceId === instanceId);
  if (provider === undefined) return null;
  const label = provider.displayName?.trim() || driverFamilyName(provider.driver);
  return (
    <>
      <div className="flex h-6 items-center justify-between gap-2 px-1 text-xs">
        <span className="truncate text-muted-foreground">{label}</span>
        {canAnswer ? (
          <Button size="micro" variant="outline" onClick={() => setOpen(true)}>
            {gt({ context: "allow reading an agent's usage limits" })`Set up`}
          </Button>
        ) : (
          <span className="text-muted-foreground">{gt`Unavailable`}</span>
        )}
      </div>
      {open ? (
        <UsageAccessDialog
          prompts={[
            {
              environmentId,
              environmentLabel: "",
              instanceId,
              driver: provider.driver,
            },
          ]}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}

/** The thread's context window plus live session telemetry (cache hit %, tok/s, output, tools, cost). */
export function ThreadDetailsContext({ usage }: { readonly usage: ContextWindowSnapshot }) {
  const maxTokens = usage.maxTokens != null && usage.maxTokens > 0 ? usage.maxTokens : null;
  const used =
    maxTokens !== null && usage.usedPercentage !== null
      ? Math.round(Math.max(0, Math.min(100, usage.usedPercentage)))
      : null;
  const threshold = usage.autoCompactThreshold ?? null;
  const tick =
    maxTokens !== null && threshold !== null && threshold > 0 && threshold < maxTokens
      ? (threshold / maxTokens) * 100
      : null;
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const formattingLocale = useFormattingLocale();
  const usedTokens = formatContextWindowTokens(usage.usedTokens, formattingLocale);

  const cacheHitPct =
    usage.lastInputTokens != null &&
    usage.lastInputTokens > 0 &&
    usage.lastCachedInputTokens != null
      ? Math.round((usage.lastCachedInputTokens / usage.lastInputTokens) * 100)
      : usage.inputTokens != null && usage.inputTokens > 0 && usage.cachedInputTokens != null
        ? Math.round((usage.cachedInputTokens / usage.inputTokens) * 100)
        : null;

  const tokPerSec =
    usage.outputTokens != null &&
    usage.outputTokens > 0 &&
    usage.durationMs != null &&
    usage.durationMs >= 500
      ? Math.round(usage.outputTokens / (usage.durationMs / 1_000))
      : null;

  const microPills: Array<{
    readonly key: string;
    readonly text: string;
    readonly highlight?: boolean;
  }> = [];
  if (cacheHitPct !== null && cacheHitPct > 0) {
    microPills.push({
      key: "cache",
      text: gt`Cache ${{ pct: Math.min(100, cacheHitPct) }}%`,
      highlight: cacheHitPct >= 70,
    });
  }
  if (tokPerSec !== null && tokPerSec > 0) {
    microPills.push({ key: "speed", text: `${tokPerSec} tok/s` });
  }
  if (usage.outputTokens != null && usage.outputTokens > 0) {
    microPills.push({
      key: "out",
      text: gt`Out ${{ tokens: formatContextWindowTokens(usage.outputTokens, formattingLocale) }}`,
    });
  }
  if (usage.reasoningOutputTokens != null && usage.reasoningOutputTokens > 0) {
    microPills.push({
      key: "think",
      text: gt`Think ${{ tokens: formatContextWindowTokens(usage.reasoningOutputTokens, formattingLocale) }}`,
    });
  }
  if (usage.toolUses != null && usage.toolUses > 0) {
    microPills.push({ key: "tools", text: gt`Tools ${{ count: usage.toolUses }}` });
  }
  if (usage.cost != null && usage.cost.amount > 0) {
    const prefix = usage.cost.currency === "USD" ? "$" : `${usage.cost.currency} `;
    microPills.push({ key: "cost", text: `${prefix}${usage.cost.amount.toFixed(2)}` });
  }
  if (microPills.length < 2 && usage.remainingTokens != null && usage.remainingTokens > 0) {
    microPills.push({
      key: "free",
      text: gt`Free ${{ tokens: formatContextWindowTokens(usage.remainingTokens, formattingLocale) }}`,
    });
  }

  const valueText =
    maxTokens !== null
      ? used !== null
        ? `${used}% · ${usedTokens} / ${formatContextWindowTokens(maxTokens, formattingLocale)}`
        : `${usedTokens} / ${formatContextWindowTokens(maxTokens, formattingLocale)}`
      : usedTokens;

  return (
    <ThreadDetailsSection
      headingId="thread-details-context-heading"
      title={gt`Context window`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="flex flex-col gap-1">
        <div className="grid grid-cols-[auto_minmax(2.5rem,1fr)_auto] gap-x-2.5 text-xs">
          <UsageRow
            label={gt({ context: "context window row label" })`Context`}
            fill={used}
            tone={used === null ? null : used >= 90 ? "error" : used >= 80 ? "warning" : null}
            tick={tick}
            muted
            value={valueText}
            ariaValue={used !== null ? gt`${{ used }}% used` : gt`${{ usedTokens }} tokens used`}
            tooltip={
              <>
                <span className="text-foreground">
                  {used !== null
                    ? gt`Context: ${{ used }}% used`
                    : gt`Context: ${{ usedTokens }} tokens used`}
                </span>
                {maxTokens !== null ? (
                  <span className="text-muted-foreground">
                    {gt`${{ used: usage.usedTokens.toLocaleString(locale) }} of ${{ max: maxTokens.toLocaleString(locale) }} tokens`}
                  </span>
                ) : null}
                {threshold !== null && threshold > 0 ? (
                  <span className="text-muted-foreground">
                    {formatContextWindowCompactionMessage(threshold, m)}
                  </span>
                ) : null}
              </>
            }
          />
        </div>

        {microPills.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1 px-2.5 pb-0.5">
            {microPills.map((pill) => (
              <span
                key={pill.key}
                className={cn(
                  "rounded-md border px-1.5 py-0.5 text-3xs font-medium tabular-nums",
                  pill.highlight
                    ? "border-success/30 bg-success/10 text-success-foreground"
                    : "border-border/60 bg-secondary/55 text-muted-foreground",
                )}
              >
                {pill.text}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}

/** One label, gauge bar, and value row; hovering opens the details tooltip. */
export function UsageRow({
  label,
  fill,
  tone,
  tick = null,
  value,
  ariaValue = value,
  description = [],
  tooltip,
  muted = false,
  opensUsage = false,
}: {
  readonly label: string;
  readonly fill: number | null;
  readonly tone: UsageTone;
  readonly tick?: number | null;
  readonly value: string;
  readonly ariaValue?: string;
  readonly description?: readonly string[];
  readonly tooltip: ReactNode;
  readonly muted?: boolean;
  readonly opensUsage?: boolean;
}) {
  const gt = useGT();
  const descriptionId = useId();
  const rowProps = {
    "aria-label": gt`${{ label }}: ${{ value: ariaValue }}`,
    "aria-describedby": description.length > 0 ? descriptionId : undefined,
    className: cn(
      "col-span-3 grid h-6 grid-cols-subgrid items-center rounded-lg px-2.5 outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]",
      opensUsage
        ? "group cursor-pointer active:bg-black/[0.06] dark:active:bg-white/[0.12]"
        : "cursor-default",
    ),
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          opensUsage ? <Link to="/usage" {...rowProps} /> : <div tabIndex={0} {...rowProps} />
        }
      >
        <span className="max-w-28 truncate text-muted-foreground group-hover:text-foreground">
          {label}
        </span>
        {fill !== null ? (
          <span className="relative h-1.5 rounded-full bg-muted-foreground/20 dark:bg-white/12">
            {fill > 0 ? (
              <span
                className={cn(
                  "absolute inset-y-0 left-0 rounded-full transition-[width] duration-200",
                  tone === "error"
                    ? "bg-error"
                    : tone === "warning"
                      ? "bg-warning"
                      : muted
                        ? "bg-foreground/80"
                        : "bg-foreground/85",
                )}
                style={{ width: `max(${fill}%, 4px)` }}
              />
            ) : null}
            {tick !== null ? (
              <span
                aria-hidden
                className="absolute -top-[2.5px] h-[11px] w-[1.5px] -translate-x-1/2 rounded-full bg-foreground/80"
                style={{ left: `clamp(0.5px, ${tick}%, calc(100% - 0.5px))` }}
              />
            ) : null}
          </span>
        ) : null}
        <span
          className={cn(
            "text-end font-medium whitespace-nowrap tabular-nums",
            fill === null && "col-span-2",
            tone === "error"
              ? "text-error-foreground"
              : tone === "warning"
                ? "text-warning-foreground"
                : fill === null
                  ? "text-muted-foreground"
                  : "text-foreground/85",
          )}
        >
          {value}
        </span>
        {description.length > 0 ? (
          <span id={descriptionId} hidden>
            {description.join(". ")}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={16}>
        <div className="flex flex-col gap-0.5">
          {tooltip}
          {opensUsage ? <span className="text-muted-foreground">{gt`Open usage`}</span> : null}
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
