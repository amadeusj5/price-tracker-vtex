import type { GithubRun, GithubRunState, GithubRunsPage } from './types';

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

function stateOf(run: WorkflowRun): GithubRunState {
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

export async function collectRuns(config: GithubConfig, page: number, pageSize: number, fetcher: typeof fetch = fetch): Promise<GithubRunsPage> {
  const url = `https://api.github.com/repos/${config.repo}/actions/workflows/${config.workflow}/runs?per_page=${pageSize}&page=${page}`;
  const response = await fetcher(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${config.token}`,
      'User-Agent': 'price-tracker-vtex-admin',
      'X-GitHub-Api-Version': '2022-11-28',
    },
  });
  if (!response.ok) throw new Error(`GitHub runs returned ${response.status}`);
  const body = (await response.json()) as { total_count: number; workflow_runs: WorkflowRun[] };
  return {
    configured: true,
    page,
    pageSize,
    total: body.total_count,
    runs: body.workflow_runs.map((run) => ({
      id: run.id,
      number: run.run_number,
      state: stateOf(run),
      trigger: triggerOf(run),
      createdAt: run.created_at,
      updatedAt: run.updated_at,
      url: run.html_url,
    })),
  };
}
