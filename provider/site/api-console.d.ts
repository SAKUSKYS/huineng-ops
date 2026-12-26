export function mountApiConsole(root: HTMLElement, config: {
  scope: 'provider' | 'project'
  request?: (path: string, init: RequestInit) => Promise<Response>
}): () => void
