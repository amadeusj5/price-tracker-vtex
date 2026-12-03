import type { GithubJob, GithubRun, GithubRunState, GithubRunsPage } from './types';

export interface GithubConfig {
  repo: string;
  workflow: string;
  token: string;
}

interface WorkflowRun {
  id: number;
  run_number: number;
  status: string;
  conclusion: string | null;
  event: string;
  created_at: string;
  updated_at: string;
  html_url: string;
  triggering_actor?: { login?: string } | null;
  actor?: { login?: string } | null;
}

interface WorkflowJob {
  name: string;
  status: string;
  conclusion: string | null;
  started_at: string | null;
  completed_at: string | null;
  html_url: string;
}

function stateOf(run: { status: string; conclusion: string | null }): GithubRunState {
  if (run.status === 'queued' || run.status === 'waiting' || run.status === 'pending' || run.status === 'requested') return 'queued';
  if (run.status === 'in_progress') return 'in_progress';
  if (run.conclusion === 'success') return 'success';
  if (run.conclusion === 'failure' || run.conclusion === 'timed_out' || run.conclusion === 'startup_failure') return 'failure';
  if (run.conclusion === 'cancelled') return 'cancelled';
  return 'other';
}

// Both the Worker's cron and a person in GitHub's UI start collect.yml with workflow_dispatch; the
// Worker's calls are made with the owner's token too, so only the GitHub UI's "Run workflow" can't be told apart.
// Runs created at the cron minute (:07 UTC) are the Worker's.
function triggerOf(run: WorkflowRun): GithubRun['trigger'] {
  if (run.event !== 'workflow_dispatch') return 'other';
  return new Date(run.created_at).getUTCMinutes() === 7 ? 'dispatch' : 'manual';
}

function headers(config: GithubConfig): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${config.token}`,
    'User-Agent': 'price-tracker-vtex-admin',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

// collect.yml runs one matrix job per store, named "collect (<store key>)".
const storeJobName = (store: string) => `collect (${store})`;

/** The store's job in one run, or null when the run had none. */
async function storeJob(config: GithubConfig, runId: number, store: string, fetcher: typeof fetch): Promise<GithubJob | null> {
  const url = `https://api.github.com/repos/${config.repo}/actions/runs/${runId}/jobs?per_page=30`;
  const response = await fetcher(url, { headers: headers(config) });
  if (!response.ok) throw new Error(`GitHub jobs returned ${response.status}`);
  const body = (await response.json()) as { jobs: WorkflowJob[] };
  const job = body.jobs.find((candidate) => candidate.name === storeJobName(store));
  if (!job) return null;
  return { state: stateOf(job), startedAt: job.started_at, completedAt: job.completed_at, url: job.html_url };
}

export async function collectRuns(
  config: GithubConfig,
  page: number,
  pageSize: number,
  fetcher: typeof fetch = fetch,
  store: string | null = null,
): Promise<GithubRunsPage> {
  const url = `https://api.github.com/repos/${config.repo}/actions/workflows/${config.workflow}/runs?per_page=${pageSize}&page=${page}`;
  const response = await fetcher(url, { headers: headers(config) });
  if (!response.ok) throw new Error(`GitHub runs returned ${response.status}`);
  const body = (await response.json()) as { total_count: number; workflow_runs: WorkflowRun[] };
  const runs: GithubRun[] = body.workflow_runs.map((run) => ({
    id: run.id,
    number: run.run_number,
    state: stateOf(run),
    trigger: triggerOf(run),
    createdAt: run.created_at,
    updatedAt: run.updated_at,
    url: run.html_url,
  }));
  if (store !== null) {
    const jobs = await Promise.all(runs.map((run) => storeJob(config, run.id, store, fetcher)));
    runs.forEach((run, index) => (run.storeJob = jobs[index]));
  }
  return { configured: true, page, pageSize, total: body.total_count, runs };
}
