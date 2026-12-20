// In-memory DeliveryTransport for drive (docs/drive.md "Rules a fake must satisfy").
export const PR_NUMBER = 42;
export const OWNER = 'factory-owner';
export const REPO = 'factory-repo';
const REPOSITORY = `${OWNER}/${REPO}`;

export function transport(): unknown {
  interface Pull {
    number: number;
    headRef: string;
    headSha: string;
    body: string;
    state: 'open' | 'closed';
    merged: boolean;
    mergeSha: string | null;
  }
  const heads = new Map<string, string>();
  const pulls: Pull[] = [];
  const view = (p: Pull) => ({
    number: p.number,
    headRepository: REPOSITORY,
    baseRepository: REPOSITORY,
    headRef: p.headRef,
    baseRef: 'develop',
    headSha: p.headSha,
    body: p.body,
    state: p.state,
    merged: p.merged,
    mergeSha: p.mergeSha,
  });
  const find = (n: number): Pull => {
    const pull = pulls.find((p) => p.number === n);
    if (!pull) throw new Error(`fixture: no pull request ${n}`);
    return pull;
  };
  return {
    async verifyIdentity() {},
    async branchHead(branch: string) {
      return heads.get(branch) ?? null;
    },
    async push(branch: string, sha: string) {
      heads.set(branch, sha);
      for (const p of pulls) if (p.headRef === branch && p.state === 'open') p.headSha = sha;
    },
    async findPullRequests(branch: string) {
      return pulls.filter((p) => p.headRef === branch && p.state === 'open').map(view);
    },
    async createPullRequest(branch: string, body: string) {
      const headSha = heads.get(branch);
      if (!headSha) throw new Error(`fixture: branch ${branch} was not pushed`);
      const pull: Pull = {
        number: PR_NUMBER,
        headRef: branch,
        headSha,
        body,
        state: 'open',
        merged: false,
        mergeSha: null,
      };
      pulls.push(pull);
      return view(pull);
    },
    async pullRequest(n: number) {
      return view(find(n));
    },
    async requiredChecks(pr: { headSha: string }) {
      return ['gate', 'commits'].map((name) => ({
        name,
        headSha: pr.headSha,
        trusted: true,
        conclusion: 'success',
      }));
    },
    async postMergeGate() {},
    async merge(n: number, sha: string) {
      const pull = find(n);
      if (pull.headSha !== sha) throw new Error('fixture: merge sha is not the head');
      pull.state = 'closed';
      pull.merged = true;
      pull.mergeSha = sha;
    },
    async verifyMerge(pr: { number: number }) {
      const pull = find(pr.number);
      return pull.merged && pull.mergeSha !== null;
    },
  };
}
