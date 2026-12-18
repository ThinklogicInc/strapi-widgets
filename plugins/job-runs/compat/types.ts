/**
 * The published types, as an adopter's TypeScript app uses them (ADR-0004, "Checks on every
 * published package's types and API"). The compat runner copies this file into the test app and
 * type-checks the app with its own tsconfig: Strapi's server settings (CommonJS, node10
 * resolution), against the installed tarball. Never run. Compiling is the test: every public
 * server type is used once, so a type that doesn't resolve, or a declaration that imports a
 * package adopters don't install, fails the leg.
 */

import type {
  CurrentRun,
  JobContext,
  JobDefinition,
  JobRegistry,
  JobRunEvent,
  JobRunEventData,
  JobRunEventType,
  JobRunner,
  LogLevel,
  NotStartedReason,
  PinoStreamOptions,
  RunOutcome,
  RunResult,
  RunStatus,
  RunTrigger,
  StartOptions,
  StartResult,
} from '@thinklogicinc/strapi-plugin-job-runs/strapi-server';
/**
 * The published types, as an adopter's TypeScript app uses them (ADR-0004, "Checks on every
 * published package's types and API"). The compat runner copies this file into the test app and
 * type-checks the app with its own tsconfig: Strapi's server settings (CommonJS, node10
 * resolution), against the installed tarball. Never run. Compiling is the test: every public
 * server type is used once, so a type that doesn't resolve, or a declaration that imports a
 * package adopters don't install, fails the leg.
 */
import plugin, {
  captureLog,
  getCurrentRun,
  jobRunsPinoStream,
  jobRunsWinstonTransport,
} from '@thinklogicinc/strapi-plugin-job-runs/strapi-server';

type Report = { rows: number };

export const report: JobDefinition<Report> = {
  name: 'compat-types-report',
  schedule: '0 0 3 * * *',
  singleton: true,
  overlap: 'skip',
  retention: { days: 30, maxRuns: 100 },
  async run(ctx: JobContext<Report>) {
    const level: LogLevel = 'info';
    ctx.log[level]('started', { trigger: ctx.trigger satisfies RunTrigger });
    ctx.setData({ rows: 1 });
    ctx.setSummary('1 row');
    if (ctx.signal.aborted) {
      ctx.skip('aborted');
    }
  },
};

export const start = async (registry: JobRegistry, runner: JobRunner) => {
  registry.register(report);
  const options: StartOptions = { trigger: 'manual', triggeredBy: null };
  // `!started.ran` must narrow without strictNullChecks too (Strapi's default app tsconfig), and so
  // must `=== false`: this file is type-checked with strict on and off.
  const started: StartResult = await runner.start(report.name, options);
  if (!started.ran) {
    const reason: NotStartedReason = started.reason;
    const result: RunResult = await runner.run(report.name, options);
    if (result.ran === false) {
      return { reason: result.reason };
    }
    return { reason, status: result.status };
  }
  const outcome: RunOutcome = await started.done;
  return outcome;
};

export const onEvent = (event: JobRunEvent) => {
  const type: JobRunEventType = event.type;
  const data: JobRunEventData = event.data;
  const status: RunStatus = data.status;
  return { type, status, job: data.jobName, failures: data.consecutiveFailures };
};

export const logging = () => {
  const run: CurrentRun | null = getCurrentRun();
  const options: PinoStreamOptions = {};
  return [run, captureLog('info', 'line'), jobRunsPinoStream(options), jobRunsWinstonTransport()];
};

export const serverPlugin: typeof plugin = plugin;
