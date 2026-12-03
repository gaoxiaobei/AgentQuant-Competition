import { queryOptions } from '@tanstack/react-query'
import { api, ApiError } from './api'
import type { Run } from './api'

export const catalogQuery = queryOptions({
  queryKey: ['catalog'],
  queryFn: ({ signal }) => api.catalog(signal),
  staleTime: 60_000,
})

export function datasetQuery(scope: string) {
  return queryOptions({
    queryKey: ['participant', scope, 'datasets'],
    queryFn: ({ signal }) => api.datasets(signal),
    enabled: scope !== 'demo',
    staleTime: 30_000,
  })
}

export function submissionsQuery(scope: string, offset = 0, limit?: number) {
  return queryOptions({
    queryKey: ['participant', scope, 'submissions', offset, limit],
    queryFn: ({ signal }) => api.submissions(signal, scope !== 'demo', offset, limit),
    staleTime: 15_000,
  })
}

export function validationDatasetsQuery(scope: string) {
  return queryOptions({
    queryKey: ['participant', scope, 'validation-datasets'],
    queryFn: ({ signal }) => api.validationDatasets(signal),
    enabled: scope !== 'demo',
    staleTime: 60_000,
  })
}

export function smokeQuery(scope: string, submissionId?: string) {
  return queryOptions({
    queryKey: ['participant', scope, 'smoke', submissionId],
    queryFn: ({ signal }) => api.smokeStatus(submissionId!, signal),
    enabled: scope !== 'demo' && !!submissionId,
    refetchInterval: ({ state }) => isPending(state.data?.latest ?? undefined) ? 1500 : false,
  })
}

export function runQuery(scope: string, id: string) {
  return queryOptions({
    queryKey: ['participant', scope, 'runs', id],
    queryFn: ({ signal }) => api.run(id, signal, scope !== 'demo'),
  })
}

export function resultPart<T>(scope: string, id: string, part: string, load: (signal: AbortSignal) => Promise<T>, params: number[] = []) {
  return queryOptions({
    queryKey: ['participant', scope, 'runs', id, part, ...params],
    queryFn: ({ signal }) => load(signal),
    staleTime: Infinity,
    retry: (count, error) => count < 2 && (!(error instanceof ApiError)
      || error.status >= 500 || error.code === 'RESULT_UNAVAILABLE'),
    retryDelay: (count) => 1_000 * (count + 1),
  })
}

export const competitionQuery = queryOptions({
  queryKey: ['public', 'track-2', 'competition'],
  queryFn: async ({ signal }) => ({ state: await api.competition(signal), receivedAt: performance.now() }),
  staleTime: 15_000,
  refetchInterval: ({ state }) => state.error ? false : 30_000,
})

export function teamQuery(identityId: string, teamId: string) {
  return queryOptions({
    queryKey: ['participant', identityId, 'team', teamId],
    queryFn: ({ signal }) => api.team(teamId, signal),
  })
}

export function isPending(run?: Run) {
  return run?.status === 'QUEUED' || run?.status === 'RUNNING'
}
