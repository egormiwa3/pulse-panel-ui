import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  type HostPressureLevel,
  type HostResourcesSnapshot,
  worstHostPressureLevel,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, plural, part } from "gt-react";
import { use, useState, useSyncExternalStore } from "react";

import { formatBytes } from "../../lib/formatBytes";
import { environmentHostPressureAtom, environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { HiddenThreadContext } from "./backgroundThread";
import {
  type HostStorageSummary,
  percentOf,
  summarizeHostStorage,
} from "./ThreadDetailsMachineLoad.logic";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { UsageRow, type UsageTone } from "./ThreadDetailsUsage";

const IDLE_HOST_RESOURCES_ATOM = Atom.make(
  AsyncResult.initial<HostResourcesSnapshot, never>(),
).pipe(Atom.withLabel("thread-details:machine-load:idle"));

function subscribeDocumentVisibility(onStoreChange: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("visibilitychange", onStoreChange);
  return () => document.removeEventListener("visibilitychange", onStoreChange);
}

function readDocumentVisible(): boolean {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

const readServerDocumentVisible = () => true;

const GIB = 1024 ** 3;

const toneOf = (level: HostPressureLevel | undefined): UsageTone =>
  level === "severe" ? "error" : level === "elevated" ? "warning" : null;

function CpuSparkline({
  points,
  tone,
}: {
  readonly points: ReadonlyArray<number>;
  readonly tone: UsageTone;
}) {
  if (points.length === 0) return null;
  const samples = points.length === 1 ? [points[0]!, points[0]!] : points;
  const width = 64;
  const height = 16;
  const padX = 2;
  const innerW = width - padX * 2;
  const step = innerW / Math.max(1, samples.length - 1);
  const coords = samples.map((pct, idx) => {
    const x = Number((padX + idx * step).toFixed(1));
    const clamped = Math.max(0, Math.min(100, pct));
    const y = Number((height - 2.5 - (clamped / 100) * (height - 5)).toFixed(1));
    return { x, y };
  });
  const last = coords.at(-1)!;
  const linePath = `M ${coords.map((c) => `${c.x},${c.y}`).join(" L ")}`;
  const areaPath = `${linePath} L ${last.x},${height} L ${coords[0]!.x},${height} Z`;
  const strokeClass =
    tone === "error" ? "text-error" : tone === "warning" ? "text-warning" : "text-success";

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden
      className={strokeClass}
    >
      <path d={areaPath} fill="currentColor" fillOpacity={0.16} />
      <path
        d={linePath}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={last.x} cy={last.y} r={2} fill="currentColor" />
    </svg>
  );
}

function DiskTooltip({
  storage,
  diskPressure,
  pressureFreeBytes,
}: {
  readonly storage: HostStorageSummary;
  readonly diskPressure: HostPressureLevel | undefined;
  readonly pressureFreeBytes: number | null | undefined;
}) {
  const gt = useGT();
  const primaryFree = formatBytes(storage.primary.freeBytes);
  const primaryTotal = formatBytes(storage.primary.totalBytes);
  const totalUsed = formatBytes(storage.usedAllBytes);
  const totalCapacity = formatBytes(storage.totalAllBytes);
  const totalFree = formatBytes(storage.freeAllBytes);
  const diskCount = storage.disks.length;
  const hasWarning = diskPressure === "severe" || diskPressure === "elevated";
  const warningFreeBytes =
    storage.primarySource === "t3"
      ? pressureFreeBytes != null
        ? Math.min(storage.primary.freeBytes, pressureFreeBytes)
        : storage.primary.freeBytes
      : (pressureFreeBytes ?? null);
  const warningFree = warningFreeBytes === null ? null : formatBytes(warningFreeBytes);
  const singleDiskMatchesGauge =
    diskCount === 1 &&
    (storage.primarySource === "disks" ||
      (storage.disks[0]!.totalBytes === storage.primary.totalBytes &&
        storage.disks[0]!.freeBytes === storage.primary.freeBytes));
  const showDiskBreakdown = diskCount > 1 || (diskCount === 1 && !singleDiskMatchesGauge);

  let summaryHeadline: string;
  let summaryDetail: string;
  if (diskCount > 1) {
    summaryHeadline = gt`${{ free: totalFree }} free across ${plural(
      { count: diskCount },
      {
        one: part`${{ count: diskCount }} disk`,
        other: part`${{ count: diskCount }} disks`,
      },
    )}`;
    summaryDetail = gt`${{ used: totalUsed }} / ${{ total: totalCapacity }} used (${{ percent: storage.allUsedPercent }}%)`;
  } else if (singleDiskMatchesGauge) {
    summaryHeadline = gt`${{ free: totalFree }} free of ${{ total: totalCapacity }}`;
    summaryDetail = gt`${{ percent: storage.allUsedPercent }}% used · 1 disk · ${{ name: storage.disks[0]!.displayName }}`;
  } else {
    summaryHeadline = gt`${{ free: primaryFree }} free of ${{ total: primaryTotal }}`;
    summaryDetail = gt`${{ percent: storage.primary.usedPercent }}% used`;
  }

  return (
    <>
      {diskPressure === "severe" ? (
        <>
          <span className="text-error-foreground">
            {warningFree !== null
              ? gt`Almost out of disk space · ${{ free: warningFree }} free`
              : gt`Almost out of disk space`}
          </span>
          <span className="text-muted-foreground">
            {gt`Agents fail once the disk is full. Free space or remove unused worktrees.`}
          </span>
        </>
      ) : diskPressure === "elevated" ? (
        <span className="text-warning-foreground">
          {warningFree !== null
            ? gt`Running low on disk space · ${{ free: warningFree }} free`
            : gt`Running low on disk space`}
        </span>
      ) : null}
      <div
        className={
          hasWarning
            ? "mt-1.5 flex flex-col gap-0.5 border-t border-border/60 pt-1.5"
            : "flex flex-col gap-0.5"
        }
      >
        <span className="text-foreground">{summaryHeadline}</span>
        <span className="text-muted-foreground">{summaryDetail}</span>
      </div>
      {showDiskBreakdown ? (
        <div className="mt-1.5 grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 gap-y-0.5 border-t border-border/60 pt-1.5 tabular-nums">
          {storage.disks.map((disk) => (
            <div key={disk.mount} className="col-span-3 grid grid-cols-subgrid items-baseline">
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span className="truncate text-foreground">{disk.displayName}</span>
                {disk.isT3Storage ? (
                  <span className="shrink-0 text-3xs text-muted-foreground">T3</span>
                ) : null}
              </span>
              <span className="whitespace-nowrap text-end text-foreground/80">
                {`${formatBytes(disk.usedBytes)} / ${formatBytes(disk.totalBytes)}`}
              </span>
              <span className="whitespace-nowrap text-end text-muted-foreground">
                {`${disk.usedPercent}%`}
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

/** CPU, memory and disk on the machine the thread runs on, colored by whether work there stalls. */
export function ThreadDetailsMachineLoad({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const hiddenThread = use(HiddenThreadContext);
  const documentVisible = useSyncExternalStore(
    subscribeDocumentVisibility,
    readDocumentVisible,
    readServerDocumentVisible,
  );
  const pollingActive = !hiddenThread && documentVisible;
  const result = useAtomValue(
    pollingActive
      ? serverEnvironment.liveHostResources({ environmentId, input: {} })
      : IDLE_HOST_RESOURCES_ATOM,
  );
  const pressure = useAtomValue(environmentHostPressureAtom, (pressures) =>
    pressures.get(environmentId),
  );
  const connected = useAtomValue(
    environmentPresentations.presentationsAtom,
    (presentations) => presentations.get(environmentId)?.connection.phase === "connected",
  );
  // A reconnecting query keeps its last sample, also briefly after it reconnects. Live gauges
  // stay hidden until a sample newer than the one held when the connection dropped arrives.
  const sample = result._tag === "Success" ? result.value : null;
  const [staleSample, setStaleSample] = useState<typeof sample>(null);
  const [cpuHistory, setCpuHistory] = useState<{
    readonly envId: EnvironmentId;
    readonly lastSampledAt: number;
    readonly points: ReadonlyArray<number>;
  }>({ envId: environmentId, lastSampledAt: -1, points: [] });

  if (!connected && sample !== null && sample !== staleSample) setStaleSample(sample);
  if (!connected || sample === null || sample === staleSample) return null;
  const snapshot = sample;
  const cpuPct = snapshot.cpuUtilization === null ? null : percentOf(snapshot.cpuUtilization);
  if (
    cpuPct !== null &&
    (cpuHistory.envId !== environmentId || snapshot.sampledAt > cpuHistory.lastSampledAt)
  ) {
    const prev = cpuHistory.envId === environmentId ? cpuHistory.points : [];
    setCpuHistory({
      envId: environmentId,
      lastSampledAt: snapshot.sampledAt,
      points: [...prev.slice(-23), cpuPct],
    });
  }

  const usedMemory = snapshot.totalMemoryBytes - snapshot.availableMemoryBytes;
  const memPct =
    snapshot.totalMemoryBytes > 0 ? percentOf(usedMemory / snapshot.totalMemoryBytes) : null;
  const storage = summarizeHostStorage(snapshot);
  // CPU and storage stalls both slow work down, so the CPU row carries the worse of the two.
  const rawCpuTone =
    pressure === undefined
      ? null
      : toneOf(worstHostPressureLevel({ ...pressure, memory: "none", disk: "none" }));
  const cpuTone: UsageTone =
    rawCpuTone ??
    (cpuPct !== null && cpuPct >= 92
      ? "error"
      : cpuPct !== null && cpuPct >= 80
        ? "warning"
        : null);
  const memTone: UsageTone =
    toneOf(pressure?.memory) ??
    (memPct !== null && memPct >= 93
      ? "error"
      : memPct !== null && memPct >= 84
        ? "warning"
        : null);
  const freeDiskBytes = storage?.primary.freeBytes ?? null;
  const diskTone: UsageTone =
    toneOf(pressure?.disk) ??
    (freeDiskBytes !== null && freeDiskBytes < 8 * GIB
      ? "error"
      : freeDiskBytes !== null && freeDiskBytes < 18 * GIB
        ? "warning"
        : null);
  const computeTone: UsageTone =
    cpuTone === "error" || memTone === "error"
      ? "error"
      : cpuTone === "warning" || memTone === "warning"
        ? "warning"
        : null;
  const sparkPoints = cpuHistory.envId === environmentId ? cpuHistory.points : [];
  const topAgents = pressure?.heaviestAgents.slice(0, 2) ?? [];

  return (
    <ThreadDetailsSection
      headingId="thread-details-machine-load-heading"
      title={gt`Machine load`}
      showHeading={false}
      data-thread-details-compact-rows
    >
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2 px-2.5 pb-0.5">
          <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
            <span
              aria-hidden
              className={
                computeTone === "error"
                  ? "size-2 shrink-0 rounded-full bg-error"
                  : computeTone === "warning"
                    ? "size-2 shrink-0 rounded-full bg-warning"
                    : "size-2 shrink-0 rounded-full bg-success"
              }
            />
            <span className="shrink-0 font-semibold whitespace-nowrap text-foreground/90 tabular-nums">
              {gt`${plural(
                { count: snapshot.cpuCount },
                {
                  one: part`${{ count: snapshot.cpuCount }} CPU`,
                  other: part`${{ count: snapshot.cpuCount }} CPUs`,
                },
              )}`}
            </span>
            {memPct !== null ? (
              <span className="truncate text-muted-foreground tabular-nums">
                {`· ${gt({ context: "machine load row label" })`Memory`} ${memPct}%`}
              </span>
            ) : null}
          </div>
          <div className="shrink-0">
            <CpuSparkline points={sparkPoints} tone={cpuTone} />
          </div>
        </div>

        <div className="grid grid-cols-[auto_minmax(1.5rem,1fr)_auto] gap-x-3 text-xs">
          <UsageRow
            label={gt({ context: "machine load row label" })`CPU`}
            fill={cpuPct}
            tone={cpuTone}
            muted
            value={cpuPct === null ? gt`Unavailable` : `${cpuPct}%`}
            tooltip={
              <span className="text-foreground">
                {rawCpuTone === null
                  ? gt`${plural(
                      { count: snapshot.cpuCount },
                      {
                        one: part`${{ count: snapshot.cpuCount }} CPU`,
                        other: part`${{ count: snapshot.cpuCount }} CPUs`,
                      },
                    )}`
                  : gt`Work waits for a free CPU or for the disk, so agents run slowly.`}
              </span>
            }
          />
          <UsageRow
            label={gt({ context: "machine load row label" })`Memory`}
            fill={memPct}
            tone={memTone}
            muted
            value={`${formatBytes(usedMemory)} / ${formatBytes(snapshot.totalMemoryBytes)}`}
            tooltip={
              <span className="text-foreground">
                {pressure?.memory === undefined || pressure.memory === "none"
                  ? gt`${{ available: formatBytes(snapshot.availableMemoryBytes) }} available`
                  : gt`Agents keep waiting while the system frees up memory.`}
              </span>
            }
          />
          {storage !== null ? (
            <UsageRow
              label={gt({ context: "machine load row label" })`Disk`}
              fill={storage.primary.usedPercent}
              tone={diskTone}
              muted
              value={`${formatBytes(storage.primary.usedBytes)} / ${formatBytes(storage.primary.totalBytes)}`}
              ariaValue={gt`${{ used: formatBytes(storage.primary.usedBytes) }} of ${{ total: formatBytes(storage.primary.totalBytes) }} used, ${{ free: formatBytes(storage.primary.freeBytes) }} free`}
              tooltip={
                <DiskTooltip
                  storage={storage}
                  diskPressure={pressure?.disk}
                  pressureFreeBytes={pressure?.diskFreeBytes}
                />
              }
            />
          ) : null}
        </div>

        {topAgents.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 px-2.5 pt-0.5 text-xs tabular-nums">
            {topAgents.map((agent, idx) => (
              <span
                key={agent.threadId ?? `${agent.agent}:${idx}`}
                className="rounded-md bg-secondary/75 px-2 py-0.5 text-muted-foreground"
              >
                {`${agent.agent} · ${formatBytes(agent.memoryBytes)}${agent.cpuCores !== null ? ` · ${agent.cpuCores.toFixed(1)}c` : ""}`}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}
