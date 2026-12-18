import { checkConfig, type GitHubConfig } from './policy.ts';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export class GitHubError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`GitHub request refused (HTTP ${status})`);
    this.status = status;
  }
}

const api = 'https://api.github.com';

export class GitHubClient {
  readonly config: Readonly<GitHubConfig>;
  readonly #token: string;
  readonly #fetch: typeof fetch;
  #login: string | undefined;

  constructor(config: GitHubConfig, token: string | undefined, fetcher: typeof fetch = fetch) {
    checkConfig(config);
    if (!token || !/^[a-zA-Z0-9_.-]+$/.test(token) || /\s/.test(token)) {
      throw new Error('The trusted launcher must provide GITHUB_APP_TOKEN');
    }
    this.config = Object.freeze({ ...config });
    this.#token = token;
    this.#fetch = fetcher;
  }

  get botLogin(): string {
    if (!this.#login) throw new Error('GitHub App identity has not been verified');
    return this.#login;
  }

  async #send(method: Method, path: string, body?: unknown): Promise<Response> {
    let response: Response;
    try {
      response = await this.#fetch(`${api}${path}`, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${this.#token}`,
          'content-type': 'application/json',
          'x-github-api-version': '2022-11-28',
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new Error(
        'GitHub request could not be completed. Verify remote state before retrying.',
      );
    }
    if (!response.ok) throw new GitHubError(response.status);
    return response;
  }

  async #json<T>(response: Response): Promise<T> {
    if (response.status === 204) return undefined as T;
    try {
      return (await response.json()) as T;
    } catch {
      throw new Error('GitHub returned malformed JSON');
    }
  }

  #repositoryPath(path: string): string {
    const prefix = `/repos/${this.config.owner}/${this.config.repo}/`;
    if (!/^\/(?!\/)[^\\#\s]+$/.test(path))
      throw new Error('Expected a repository-relative GitHub API path');
    const resolved = new URL(`${api}${prefix}${path.slice(1)}`);
    if (!resolved.pathname.startsWith(prefix))
      throw new Error('GitHub request escaped the configured repository');
    return `${resolved.pathname}${resolved.search}`;
  }

  async request<T>(method: Method, path: string, body?: unknown): Promise<T> {
    if (method !== 'GET') void this.botLogin;
    return this.#json<T>(await this.#send(method, this.#repositoryPath(path), body));
  }

  async list<T>(path: string): Promise<T[]> {
    return this.#pages<T>(this.#repositoryPath(path), (data) => data as T[]);
  }

  async #pages<T>(path: string, entries: (value: unknown) => T[]): Promise<T[]> {
    const results: T[] = [];
    const separator = path.includes('?') ? '&' : '?';
    for (let page = 1; page <= 100; page++) {
      const response = await this.#send('GET', `${path}${separator}per_page=100&page=${page}`);
      const batch = entries(await this.#json(response));
      if (!Array.isArray(batch)) throw new Error('GitHub returned an invalid list');
      results.push(...batch);
      if (!response.headers.get('link')?.includes('rel="next"')) return results;
    }
    throw new Error('GitHub result exceeded the supported pagination limit');
  }

  async #graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const result = await this.#json<{ data?: T; errors?: unknown[] }>(
      await this.#send('POST', '/graphql', { query, variables }),
    );
    if (!result?.data || result.errors?.length) throw new Error('GitHub GraphQL request refused');
    return result.data;
  }

  async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    void this.botLogin;
    return this.#graphql<T>(query, variables);
  }

  async verifyIdentity(config: GitHubConfig = this.config): Promise<void> {
    this.#login = undefined;
    if (
      config.owner !== this.config.owner ||
      config.repo !== this.config.repo ||
      config.appId !== this.config.appId
    ) {
      throw new Error('Unexpected GitHub repository or App configuration');
    }
    const data = await this.#graphql<{ viewer?: { login?: string } }>(
      'query { viewer { login } }',
      {},
    );
    const login = data.viewer?.login;
    const slug = login ? /^([a-z0-9-]+)\[bot\]$/i.exec(login)?.[1] : undefined;
    if (!slug || !login) throw new Error('GitHub token identity is not an App bot');
    const app = await this.#json<{ id?: number; slug?: string }>(
      await this.#send('GET', `/apps/${slug}`),
    );
    if (app?.id !== config.appId || app.slug?.toLowerCase() !== slug.toLowerCase()) {
      throw new Error('GitHub token belongs to a different App than github.appId');
    }
    const repositories = await this.#pages<{ full_name?: string }>(
      '/installation/repositories',
      (value) => (value as { repositories: { full_name?: string }[] }).repositories,
    );
    const target = `${config.owner}/${config.repo}`.toLowerCase();
    if (repositories.filter((repo) => repo.full_name?.toLowerCase() === target).length !== 1) {
      throw new Error('GitHub App installation cannot access the configured repository');
    }
    this.#login = login;
  }
}
