import type { LogStore, RunStore } from '../src/contracts.js';
import type { LogEntry, Run } from '../src/types.js';

/**
 * Minimal in-memory stores, used to prove the conformance suites can be passed (a suite that no
 * store can pass is a broken suite). Not a provider: they live in tests only.
 */

const DAY_MS = 86_400_000;
const newestFirst = (a: Run, b: Run) =>
  b.startedAt.getTime() - a.startedAt.getTime() || (a.runId < b.runId ? 1 : -1);
const clone = <T>(value: T): T => structuredClone(value);

/** The memory stores' cursors are numbers; anything else is rejected the contract's way. */
const numericCursor = (cursor: string) => {
  const value = Number(cursor);
  if (!/^-?\d+$/.test(cursor) || !Number.isFinite(value)) {
    throw Object.assign(new Error('invalid page cursor'), { code: 'invalid-cursor' });
  }
  return value;
};

export const createMemoryRunStore = (): RunStore => {
  const runs = new Map<string, Run>();
  return {
    capabilities: { scope: 'instance', nativeTtl: false },
    async create(input) {
      if (runs.has(input.runId)) {
        throw new Error(`run ${input.runId} exists`);
      }
      const now = new Date();
      runs.set(input.runId, {
        ...input,
        startedAt: now,
        heartbeatAt: now,
        finishedAt: null,
        timedOutAt: null,
        durationMs: null,
        summary: null,
        data: null,
        error: null,
      });
    },
    async update(runId, patch) {
      const run = runs.get(runId);
      if (run) {
        runs.set(runId, { ...run, ...clone(patch) });
      }
    },
    async heartbeat(runId) {
      const run = runs.get(runId);
      if (run) {
        run.heartbeatAt = new Date();
      }
    },
    async get(runId) {
      const run = runs.get(runId);
      return run ? clone(run) : null;
    },
    async list({ jobName, status, cursor, limit }) {
      const matching = [...runs.values()]
        .filter((run) => run.jobName === jobName && (!status || run.status === status))
        .sort(newestFirst);
      const offset = cursor ? numericCursor(cursor) : 0;
      const items = matching.slice(offset, offset + limit).map(clone);
      const next = offset + limit;
      return { items, nextCursor: next < matching.length ? String(next) : null };
    },
    async latestByJob(jobNames) {
      const latest = new Map<string, Run>();
      for (const run of [...runs.values()].sort(newestFirst)) {
        if (jobNames.includes(run.jobName) && !latest.has(run.jobName)) {
          latest.set(run.jobName, clone(run));
        }
      }
      return latest;
    },
    async findStale(thresholdMs) {
      const now = Date.now();
      return [...runs.values()]
        .filter((run) => run.status === 'running' && now - run.heartbeatAt.getTime() > thresholdMs)
        .map(clone);
    },
    async prune(policy) {
      const deletedRunIds: string[] = [];
      const now = Date.now();
      const jobs = new Set([...runs.values()].map((run) => run.jobName));
      for (const job of jobs) {
        const rule = policy.perJob[job] ?? policy.defaults;
        const finished = [...runs.values()]
          .filter((run) => run.jobName === job && run.status !== 'running')
          .sort(newestFirst);
        finished.forEach((run, index) => {
          const tooMany = rule.maxRuns !== undefined && index >= rule.maxRuns;
          const tooOld =
            rule.days !== undefined && now - run.startedAt.getTime() > rule.days * DAY_MS;
          if (tooMany || tooOld) {
            runs.delete(run.runId);
            deletedRunIds.push(run.runId);
          }
        });
      }
      return { deletedRunIds };
    },
  };
};

export const createMemoryLogStore = (): LogStore => {
  const lines: LogEntry[] = [];
  return {
    capabilities: { scope: 'instance', nativeTtl: false },
    async append(entries) {
      for (const entry of entries) {
        if (lines.some((line) => line.runId === entry.runId && line.seq === entry.seq)) {
          throw new Error(`line ${entry.runId}/${entry.seq} exists`);
        }
      }
      lines.push(...entries.map(clone));
    },
    async query({ runId, levels, sources, cursor, limit }) {
      const after = cursor ? numericCursor(cursor) : -Infinity;
      const matching = lines
        .filter(
          (line) =>
            line.runId === runId &&
            (!levels || levels.includes(line.level)) &&
            (!sources || sources.includes(line.source))
        )
        .filter((line) => line.seq > after)
        .sort((a, b) => a.seq - b.seq);
      const items = matching.slice(0, limit).map(clone);
      const last = items.at(-1);
      return { items, nextCursor: matching.length > limit && last ? String(last.seq) : null };
    },
    async count(runId) {
      return lines.filter((line) => line.runId === runId).length;
    },
    async deleteByRunIds(runIds) {
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i];
        if (line && runIds.includes(line.runId)) {
          lines.splice(i, 1);
        }
      }
    },
    async pruneOlderThan(cutoff) {
      const before = lines.length;
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i];
        if (line && line.timestamp < cutoff) {
          lines.splice(i, 1);
        }
      }
      return before - lines.length;
    },
  };
};
