import { useAtomValue } from "@effect/atom-react";
import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
  type UsageLimitSourceSnapshots,
} from "@t3tools/contracts";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  type LimitPace,
  type LimitPool,
  type LimitPoolWindow,
  type LimitPresentations,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { UsageAccessDialog } from "../usage/UsageAccessDialog";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { nextPoolReset, poolSources } from "./ThreadDetailsUsage.logic";
import type { TokenStatsView } from "./tokenStats";

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

export interface ThreadDetailsUsageInput {
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
  readonly contextWindow: ContextWindowSnapshot | null;
  readonly tokenStats?: TokenStatsView;
}

export type UsageTone = "error" | "warning" | null;

function limitTone(left: number, pace: LimitPace | null = null): UsageTone {
  if (left <= 10) return "error";
  if (left <= 20 || (pace === "ahead" && left <= 35)) return "warning";
  return null;
}

interface LimitReading {
  readonly exhausted: boolean;
  readonly value: string;
  readonly unit: string | null;
  readonly meta: string | null;
}

/** What a quota row prints: "18% left" (plus "↻ 3d 10h" when asked), or "Out · back in 3d 10h". */
function limitReading({
  left,
  showUsed,
  resetIn,
  resetBadge = resetIn,
  showReset,
  gt,
}: {
  readonly left: number;
  readonly showUsed: boolean;
  readonly resetIn: string | null;
  readonly resetBadge?: string | null;
  readonly showReset: boolean;
  readonly gt: ReturnType<typeof useGT>;
}): LimitReading {
  if (Math.round(left) <= 0) {
    return {
      exhausted: true,
      value: gt({ context: "usage limit fully spent" })`Out`,
      unit: resetIn ? `· ${gt`back in ${{ duration: resetIn }}`}` : null,
      meta: null,
    };
  }
  return {
    exhausted: false,
    value: `${Math.round(usageLimitDisplayPercent(left, showUsed))}%`,
    unit: showUsed
      ? gt({ context: "usage limit percent suffix" })`used`
      : gt({ context: "usage limit percent suffix" })`left`,
    meta: showReset && resetBadge ? `↻ ${resetBadge}` : null,
  };
}

/** Countdown to the window's next reset; pooled windows also say how much that reset restores. */
function poolResetBadge(
  window: LimitPoolWindow,
  now: number,
  m: ReturnType<typeof useMessages>,
): string | null {
  const next = nextPoolReset(window, now);
  if (!next || next.at <= now) return null;
  const duration = formatDuration(next.at - now, m);
  return window.members.length > 1 && next.restoresPercent > 0
    ? `+${next.restoresPercent}% · ${duration}`
    : duration;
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

const TIME_WINDOW_SUFFIX_RE =
  /^(?:5-?hour|session|weekly|monthly|\d+\s*(?:h|hr|hour|d|day|w|week)s?)$/i;

/** Strips noisy boilerplate auth labels ("Google account") and extracts clean tier names. */
function cleanPlanBadge(raw: string | undefined | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (/^(?:google|apple|github)\s+account$/i.test(trimmed)) return null;
  if (/^(?:signed[\s-]in|authenticated|oauth|api[\s-]key|default)$/i.test(trimmed)) return null;
  const tierMatch = /\b(Max(?:\s*\d+x)?|Pro|Plus|Team|Enterprise)\b/i.exec(trimmed);
  if (tierMatch) {
    const tier = tierMatch[1]!.replace(/\s+/g, " ");
    return tier.charAt(0).toUpperCase() + tier.slice(1);
  }
  const shortened = trimmed
    .replace(/^(?:ChatGPT|OpenAI|Claude|Anthropic|Google|Cursor)\s+/i, "")
    .replace(/\s+Subscription.*$/i, "")
    .replace(/\s+\$?\d+.*$/i, "")
    .trim();
  if (!shortened) return null;
  return shortened.length > 9 ? `${shortened.slice(0, 8)}…` : shortened;
}

function splitBucketAndWindowLabel(
  window: Pick<LimitPoolWindow, "kind" | "label">,
  gt: ReturnType<typeof useGT>,
): { readonly bucket: string; readonly rowLabel: string } {
  const separator = window.label.indexOf(" · ");
  if (separator > 0) {
    const prefix = window.label.slice(0, separator).trim();
    const suffix = window.label.slice(separator + 3).trim();
    if (TIME_WINDOW_SUFFIX_RE.test(suffix)) {
      const rowLabel =
        window.kind === "session" || /5-?hour|session/i.test(suffix)
          ? gt`Session`
          : window.kind === "weekly" || /week/i.test(suffix)
            ? gt`Weekly`
            : suffix;
      return { bucket: normalizeBucketName(prefix), rowLabel };
    }
    return {
      bucket: "",
      rowLabel: window.label.length > 16 ? `${window.label.slice(0, 15)}…` : window.label,
    };
  }
  const trimmed = window.label.trim();
  const rowLabel =
    window.kind === "session" || /5-?hour|session/i.test(trimmed)
      ? gt`Session`
      : window.kind === "weekly" || /^week(?:ly)?$/i.test(trimmed)
        ? gt`Weekly`
        : trimmed.length > 16
          ? `${trimmed.slice(0, 15)}…`
          : trimmed;
  return { bucket: "", rowLabel };
}

interface PooledBucketGroup {
  readonly key: string;
  readonly bucketTitle: string | null;
  readonly isUntouched: boolean;
  readonly windows: readonly LimitPoolWindow[];
}

function groupPooledWindows(pool: LimitPool): readonly PooledBucketGroup[] {
  const ordered = displayLimitWindows(pool);
  if (ordered.length === 0) return [];

  const byBucket = new Map<string, LimitPoolWindow[]>();
  for (const win of ordered) {
    const sep = win.label.indexOf(" · ");
    const suffix = sep > 0 ? win.label.slice(sep + 3).trim() : "";
    const bucket =
      sep > 0 && TIME_WINDOW_SUFFIX_RE.test(suffix)
        ? normalizeBucketName(win.label.slice(0, sep))
        : "";
    const existing = byBucket.get(bucket);
    if (existing) existing.push(win);
    else byBucket.set(bucket, [win]);
  }

  const groups: PooledBucketGroup[] = [];
  for (const [bucket, bucketWindows] of byBucket) {
    const isUntouched = bucketWindows.every((win) => Math.round(win.remainingPercent) >= 100);

    groups.push({
      key: `${pool.driver}:${bucket}`,
      bucketTitle: bucket.length > 0 ? bucket : null,
      isUntouched,
      windows: bucketWindows,
    });
  }

  return groups;
}

/** Unified all-providers pooled quota matrix — 1:1 identical math with the /usage page. */
export function ThreadDetailsUsage({
  environmentId,
  providerInstanceId,
  providers,
  sources,
}: Omit<ThreadDetailsUsageInput, "contextWindow" | "tokenStats" | "model"> & {
  readonly environmentId: EnvironmentId;
  readonly model?: string | null;
}) {
  const gt = useGT();
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const globalPresentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);

  const mergedPresentations = new Map<
    EnvironmentId,
    LimitPresentations extends ReadonlyMap<EnvironmentId, infer V> ? V : never
  >(globalPresentations);
  if (!mergedPresentations.has(environmentId)) {
    mergedPresentations.set(environmentId, {
      entry: { target: { label: "" } },
      serverConfig: { providers, usageLimitSources: sources },
    });
  }

  const accounts = collectLimitAccounts(mergedPresentations);
  const rawPools = collectLimitPools(accounts, now);
  const httpSources = collectHttpQuotaSources(mergedPresentations);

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
      <div className="flex flex-col gap-3 py-0.5">
        {pools.map((pool, idx) => (
          <PoolMatrixBlock
            key={pool.driver}
            pool={pool}
            isActive={pool.driver === activeDriver}
            separated={idx > 0}
            showUsed={showUsed}
            now={now}
          />
        ))}

        {httpAccounts.map((acct, idx) => (
          <HttpQuotaBlock
            key={acct.key}
            label={acct.label}
            windows={acct.windows}
            separated={pools.length > 0 || idx > 0}
            showUsed={showUsed}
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
  showUsed,
  now,
}: {
  readonly pool: LimitPool;
  readonly isActive: boolean;
  readonly separated: boolean;
  readonly showUsed: boolean;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const [collapsed, setCollapsed] = useState(false);
  const [expandedIdleKeys, setExpandedIdleKeys] = useState<ReadonlySet<string>>(() => new Set());
  const familyName = driverFamilyName(pool.driver);
  const groups = groupPooledWindows(pool);
  if (groups.length === 0) return null;

  const accountCount = pool.accounts.length;
  const singlePlan = accountCount === 1 ? cleanPlanBadge(pool.accounts[0]?.plan) : null;
  const singleGroup = groups.length === 1 && groups[0]!.bucketTitle === null ? groups[0]! : null;
  const primaryWin = groups[0]?.windows[0];
  const primaryDisplayPct = primaryWin
    ? Math.round(usageLimitDisplayPercent(primaryWin.remainingPercent, showUsed))
    : null;
  const unit = showUsed
    ? gt({ context: "usage limit percent suffix" })`used`
    : gt({ context: "usage limit percent suffix" })`left`;

  // A group whose windows all reset together shows one countdown in its header; otherwise
  // (Gemini's session and weekly windows, say) every row carries its own.
  const sharedResetOf = (group: PooledBucketGroup): string | null | undefined => {
    if (group !== singleGroup && group.bucketTitle === null) return undefined;
    const badges = new Set(group.windows.flatMap((win) => poolResetBadge(win, now, m) ?? []));
    if (badges.size > 1) return undefined;
    return [...badges][0] ?? null;
  };
  const headerReset = singleGroup ? (sharedResetOf(singleGroup) ?? null) : null;

  const toggleIdleGroup = (key: string) => {
    setExpandedIdleKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className={cn("flex flex-col gap-1.5", separated && "border-t border-border/55 pt-2.5")}>
      <button
        type="button"
        onClick={() => setCollapsed((prev) => !prev)}
        className="group/pool flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1 text-start outline-none transition-colors hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:hover:bg-white/[0.06]"
      >
        <div className="flex min-w-0 items-center gap-2">
          <ProviderInstanceIcon
            driverKind={pool.driver}
            displayName={familyName}
            accentColor={accountCount === 1 ? pool.accounts[0]?.accentColor : undefined}
            size="compact"
            iconClassName="size-4"
          />
          <span className="shrink-0 text-sm font-semibold tracking-tight text-foreground">
            {familyName}
          </span>
          {isActive ? (
            <span
              role="img"
              aria-label={gt`Used by this thread`}
              className="size-2 shrink-0 rounded-full bg-success"
            />
          ) : null}
          {accountCount > 1 ? (
            <span className="shrink-0 rounded-md bg-secondary/80 px-1.5 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
              {`×${accountCount}`}
            </span>
          ) : singlePlan ? (
            <span className="truncate rounded-md bg-secondary/75 px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
              {singlePlan}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {collapsed && primaryDisplayPct !== null ? (
            <span className="text-xs font-semibold text-muted-foreground tabular-nums">
              {`${primaryDisplayPct}%`}
              <span className="ms-1 font-normal">{unit}</span>
            </span>
          ) : headerReset ? (
            <span className="text-xs text-muted-foreground tabular-nums">{`↻ ${headerReset}`}</span>
          ) : null}
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3.5 text-muted-foreground/60 opacity-0 transition-all group-hover/pool:opacity-100",
              collapsed && "-rotate-90 opacity-100",
            )}
          />
        </div>
      </button>

      {!collapsed ? (
        <div className="flex flex-col gap-2">
          {groups.map((group) => {
            const sharedReset = sharedResetOf(group);
            const groupReset = group.bucketTitle !== null ? (sharedReset ?? null) : null;
            const collapseIdle =
              group.isUntouched &&
              groups.length > 1 &&
              group.bucketTitle !== null &&
              !expandedIdleKeys.has(group.key);

            if (collapseIdle) {
              const idlePct = usageLimitDisplayPercent(100, showUsed);
              return (
                <button
                  key={group.key}
                  type="button"
                  onClick={() => toggleIdleGroup(group.key)}
                  className="flex h-7 items-center justify-between gap-2 rounded-lg px-2.5 text-xs text-muted-foreground outline-none transition-colors hover:bg-black/[0.035] hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring dark:hover:bg-white/[0.06]"
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate">
                    <ChevronRightIcon
                      className="size-3.5 shrink-0 text-muted-foreground/70"
                      aria-hidden
                    />
                    <span className="truncate font-medium">{group.bucketTitle}</span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums">
                    {`${idlePct}%`}
                    <span className="ms-1 font-normal">{unit}</span>
                  </span>
                </button>
              );
            }

            return (
              <div key={group.key} className="flex flex-col gap-0.5">
                {group.bucketTitle !== null ? (
                  <div className="flex items-center justify-between gap-2 px-2.5 pb-0.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {group.isUntouched && groups.length > 1 ? (
                        <button
                          type="button"
                          onClick={() => toggleIdleGroup(group.key)}
                          className="flex min-w-0 items-center gap-1 rounded text-xs font-medium text-foreground/90 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          <ChevronDownIcon
                            className="size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden
                          />
                          <span className="truncate">{group.bucketTitle}</span>
                        </button>
                      ) : (
                        <span className="truncate text-xs font-medium text-foreground/90">
                          {group.bucketTitle}
                        </span>
                      )}
                    </div>
                    {groupReset ? (
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        {`↻ ${groupReset}`}
                      </span>
                    ) : null}
                  </div>
                ) : null}

                <div className="flex flex-col">
                  {group.windows.map((win) => (
                    <PooledWindowRow
                      key={`${group.key}:${win.id}`}
                      label={splitBucketAndWindowLabel(win, gt).rowLabel}
                      window={win}
                      showUsed={showUsed}
                      showReset={sharedReset === undefined}
                      now={now}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function PooledWindowRow({
  label,
  window,
  showUsed,
  showReset,
  now,
}: {
  readonly label: string;
  readonly window: LimitPoolWindow;
  readonly showUsed: boolean;
  /** False when the group header already shows this window's reset countdown. */
  readonly showReset: boolean;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const left = window.remainingPercent;
  const displayed = usageLimitDisplayPercent(left, showUsed);
  const accounts = window.members.length;
  const from = poolSources(window);
  const sourceLabels = [...from.hubs, ...(from.signedIn ? [gt`Signed-in accounts`] : [])];
  const next = nextPoolReset(window, now);
  const resetsAt = next?.member.window.resetsAt;
  const reset =
    next && resetsAt
      ? {
          duration: formatDuration(next.at - now, m),
          time: formatUpcomingTimestamp(resetsAt, timestampFormat, now, undefined, m),
        }
      : null;

  const memberBreakdown =
    accounts > 1
      ? window.members
          .map(
            (member) => `${usageLimitDisplayPercent(remainingPercent(member.window), showUsed)}%`,
          )
          .join(" · ")
      : null;

  const details = [
    memberBreakdown ? `×${accounts}: ${memberBreakdown}` : null,
    window.pace ? m(PACE_LABEL[window.pace]) : null,
    next && reset
      ? accounts > 1
        ? gt`+${{ percent: next.restoresPercent }}% in ${{ duration: reset.duration }} · ${{ time: reset.time }}`
        : gt`Resets in ${{ duration: reset.duration }} · ${{ time: reset.time }}`
      : null,
    sourceLabels.length > 0 ? gt`From ${{ sources: sourceLabels.join(", ") }}` : null,
  ].filter((detail): detail is string => detail !== null);
  const reading = limitReading({
    left,
    showUsed,
    resetIn: reset?.duration ?? null,
    resetBadge: poolResetBadge(window, now, m),
    showReset,
    gt,
  });

  return (
    <UsageRow
      label={label}
      fill={displayed}
      tone={limitTone(left, window.pace)}
      tick={
        reading.exhausted || window.paceRemainingPercent === null
          ? null
          : usageLimitDisplayPercent(window.paceRemainingPercent, showUsed)
      }
      value={reading.value}
      unit={reading.unit}
      meta={reading.meta}
      ariaValue={showUsed ? gt`${{ used: displayed }}% used` : gt`${{ left }}% left`}
      description={details}
      opensUsage
      tooltip={
        <>
          <span className="font-medium text-foreground">
            {showUsed
              ? accounts > 1
                ? gt`${{ label: window.label }}: ${{ used: displayed }}% used across ${{ accounts }} accounts`
                : gt`${{ label: window.label }}: ${{ used: displayed }}% used`
              : accounts > 1
                ? gt`${{ label: window.label }}: ${{ left }}% left across ${{ accounts }} accounts`
                : gt`${{ label: window.label }}: ${{ left }}% left`}
          </span>
          {details.map((detail) => (
            <span key={detail} className="text-muted-foreground">
              {detail}
            </span>
          ))}
        </>
      }
    />
  );
}

function HttpQuotaBlock({
  label,
  windows,
  separated,
  showUsed,
  now,
}: {
  readonly label: string;
  readonly windows: readonly ServerProviderUsageWindow[];
  readonly separated: boolean;
  readonly showUsed: boolean;
  readonly now: number;
}) {
  const gt = useGT();
  if (windows.length === 0) return null;
  return (
    <div className={cn("flex flex-col gap-1", separated && "border-t border-border/55 pt-2.5")}>
      <span className="truncate px-2.5 text-sm font-semibold text-foreground">{label}</span>
      <div className="flex flex-col">
        {windows.map((win) => (
          <HttpWindowRow
            key={win.id}
            label={splitBucketAndWindowLabel(win, gt).rowLabel}
            contextTitle={label}
            window={win}
            showUsed={showUsed}
            now={now}
          />
        ))}
      </div>
    </div>
  );
}

function HttpWindowRow({
  label,
  contextTitle,
  window,
  showUsed,
  now,
}: {
  readonly label: string;
  readonly contextTitle: string;
  readonly window: ServerProviderUsageWindow;
  readonly showUsed: boolean;
  readonly now: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const left = remainingPercent(window);
  const displayed = usageLimitDisplayPercent(left, showUsed);
  const pace = paceOf(window, now);
  const timeLeft = paceRemainingPercent(window, now);
  const tone = limitTone(left, pace);
  const resetsAt = window.resetsAt ? Date.parse(window.resetsAt) : Number.NaN;
  const resetIn = window.resetsAt && resetsAt > now ? formatDuration(resetsAt - now, m) : null;
  const reading = limitReading({ left, showUsed, resetIn, showReset: true, gt });

  const details = [
    pace && timeLeft !== null
      ? `${m(PACE_LABEL[pace])} · ${gt`${{ timeLeft }}% of the window left`}`
      : null,
    window.resetsAt && resetsAt > now
      ? gt`Resets in ${{ duration: formatDuration(resetsAt - now, m) }} · ${{ time: formatUpcomingTimestamp(window.resetsAt, timestampFormat, now, undefined, m) }}`
      : null,
  ].filter((item): item is string => Boolean(item));

  return (
    <UsageRow
      label={label}
      fill={displayed}
      tone={tone}
      tick={
        reading.exhausted || timeLeft === null ? null : usageLimitDisplayPercent(timeLeft, showUsed)
      }
      value={reading.value}
      unit={reading.unit}
      meta={reading.meta}
      ariaValue={showUsed ? gt`${{ used: displayed }}% used` : gt`${{ left }}% left`}
      description={details}
      opensUsage
      tooltip={
        <>
          <span className="font-medium text-foreground">
            {showUsed
              ? gt`${{ label: `${contextTitle} · ${label}` }}: ${{ used: displayed }}% used`
              : gt`${{ label: `${contextTitle} · ${label}` }}: ${{ left }}% left`}
          </span>
          {details.map((detail) => (
            <span key={detail} className="text-muted-foreground">
              {detail}
            </span>
          ))}
        </>
      }
    />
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
      <div className="flex h-7 items-center justify-between gap-2 px-2.5 text-xs">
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

/** The thread's context window plus live prompt-cache hit % and output generation speed. */
export function ThreadDetailsContext({
  usage,
  stats,
}: {
  readonly usage: ContextWindowSnapshot;
  readonly stats?: TokenStatsView | undefined;
}) {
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
  // "1m" reads as minutes in a panel full of countdowns, so millions print as "1M".
  const formatTokens = (value: number | null) =>
    formatContextWindowTokens(value, formattingLocale).replace(/m$/, "M");
  const usedTokens = formatTokens(usage.usedTokens);

  const fallbackCachePct =
    usage.lastInputTokens != null &&
    usage.lastInputTokens > 0 &&
    usage.lastCachedInputTokens != null
      ? (usage.lastCachedInputTokens / usage.lastInputTokens) * 100
      : usage.inputTokens != null && usage.inputTokens > 0 && usage.cachedInputTokens != null
        ? (usage.cachedInputTokens / usage.inputTokens) * 100
        : null;

  const rawCachePct = stats?.cacheHitPercent ?? fallbackCachePct;
  const cachePct =
    rawCachePct !== null ? Math.round(Math.max(0, Math.min(100, rawCachePct))) : null;

  const fallbackSpeed =
    usage.outputTokens != null &&
    usage.outputTokens > 0 &&
    usage.durationMs != null &&
    usage.durationMs >= 500
      ? usage.outputTokens / (usage.durationMs / 1_000)
      : null;
  const rawSpeed = stats?.tokensPerSecond ?? fallbackSpeed;
  const speed = rawSpeed !== null && rawSpeed > 0 ? Math.round(rawSpeed) : null;

  const tokensText = maxTokens !== null ? `${usedTokens} / ${formatTokens(maxTokens)}` : usedTokens;

  return (
    <ThreadDetailsSection
      headingId="thread-details-context-heading"
      title={gt`Context window`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="flex flex-col">
        <UsageRow
          label={gt({ context: "context window row label" })`Context`}
          fill={used}
          tone={used === null ? null : used >= 90 ? "error" : used >= 80 ? "warning" : null}
          tick={tick}
          meta={used !== null ? tokensText : null}
          value={used !== null ? `${used}%` : tokensText}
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

        {cachePct !== null ? (
          <UsageRow
            label={gt({ context: "prompt cache hit rate row label" })`Cache hit`}
            fill={cachePct}
            tone={null}
            value={`${cachePct}%`}
            tooltip={
              <span className="text-foreground">
                {gt`Share of the latest request's input read from the prompt cache`}
              </span>
            }
          />
        ) : null}

        {speed !== null ? (
          <UsageRow
            label={gt({ context: "model output speed row label" })`Speed`}
            fill={null}
            tone={null}
            value={gt`${{ speed }} tok/s`}
            tooltip={
              <span className="text-foreground">
                {gt`Output tokens per second over the last 5 model responses`}
              </span>
            }
          />
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}

function toneTextClass(tone: UsageTone): string | null {
  return tone === "error"
    ? "text-error-foreground"
    : tone === "warning"
      ? "text-warning-foreground"
      : null;
}

/** Full-width gauge; healthy fills stay quiet so only warnings draw the eye. */
function UsageGauge({
  fill,
  tone,
  tick,
}: {
  readonly fill: number;
  readonly tone: UsageTone;
  readonly tick: number | null;
}) {
  const drained = fill <= 0 && tone === "error";
  return (
    <span
      aria-hidden
      className={cn(
        "relative block h-1.5 w-full rounded-full",
        drained ? "bg-error/25" : "bg-muted-foreground/20 dark:bg-white/15",
      )}
    >
      {fill > 0 ? (
        <span
          className={cn(
            "absolute inset-y-0 left-0 rounded-full transition-[width] duration-200",
            tone === "error" ? "bg-error" : tone === "warning" ? "bg-warning" : "bg-foreground/45",
          )}
          style={{ width: `max(${Math.min(100, fill)}%, 4px)` }}
        />
      ) : null}
      {tick !== null ? (
        <span
          className="absolute -top-[3px] h-3 w-[1.5px] -translate-x-1/2 rounded-full bg-foreground/80"
          style={{ left: `clamp(0.75px, ${tick}%, calc(100% - 0.75px))` }}
        />
      ) : null}
    </span>
  );
}

/**
 * One meter: label and value on the top line, a full-width gauge (or a custom `meter`) below,
 * so every section of the card shares the same bar start and end. Hovering opens the tooltip.
 */
export function UsageRow({
  label,
  hint = null,
  fill,
  tone,
  tick = null,
  value,
  unit = null,
  meta = null,
  meter,
  ariaValue = value,
  description = [],
  tooltip,
  opensUsage = false,
}: {
  readonly label: string;
  /** Quiet qualifier after the label, e.g. "10 cores". */
  readonly hint?: string | null;
  readonly fill: number | null;
  readonly tone: UsageTone;
  readonly tick?: number | null;
  readonly value: string;
  /** Word after the value that says what it measures, e.g. "left". */
  readonly unit?: string | null;
  /** Secondary reading before the value, e.g. a reset countdown or "25 GB free". */
  readonly meta?: string | null;
  /** Replaces the gauge, e.g. with a CPU trend line. */
  readonly meter?: ReactNode;
  readonly ariaValue?: string;
  readonly description?: readonly string[];
  readonly tooltip: ReactNode;
  readonly opensUsage?: boolean;
}) {
  const gt = useGT();
  const descriptionId = useId();
  const toneText = toneTextClass(tone);
  const rowProps = {
    "aria-label": gt`${{ label }}: ${{ value: ariaValue }}`,
    "aria-describedby": description.length > 0 ? descriptionId : undefined,
    className: cn(
      "flex min-h-7 flex-col justify-center gap-1 rounded-lg px-2.5 py-1 outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]",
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
        <span className="flex min-w-0 items-baseline justify-between gap-3 text-xs leading-4">
          <span className="min-w-0 truncate text-muted-foreground group-hover:text-foreground">
            {label}
            {hint ? <span className="text-muted-foreground/70">{` · ${hint}`}</span> : null}
          </span>
          <span className="flex shrink-0 items-baseline gap-2 whitespace-nowrap tabular-nums">
            {meta ? <span className="text-muted-foreground">{meta}</span> : null}
            <span className={cn("font-semibold", toneText ?? "text-foreground")}>
              {value}
              {unit ? (
                <span
                  className={cn(
                    "ms-1 font-normal",
                    toneText ? "opacity-75" : "text-muted-foreground",
                  )}
                >
                  {unit}
                </span>
              ) : null}
            </span>
          </span>
        </span>
        {meter ?? (fill !== null ? <UsageGauge fill={fill} tone={tone} tick={tick} /> : null)}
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
