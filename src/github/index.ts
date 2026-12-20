export { GitHubDelivery } from './adapter.ts';
export { GitHubClient, GitHubError } from './client.ts';
export {
  type DeliveryTarget,
  type DeliveryTransport,
  type GitHubConfig,
  type MergeTarget,
  match as matchPullRequest,
  mergeSpec,
  type PullRequest,
  publishSpec,
  type RequiredCheck,
} from './policy.ts';
