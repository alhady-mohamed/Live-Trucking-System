// Session bearer token held strictly in JS memory (never persisted to localStorage/sessionStorage).
let inMemoryAuthToken: string | null = null;
let inMemoryPreviewRoleId: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function setPreviewRoleHeader(roleId: string | null): void {
  inMemoryPreviewRoleId = roleId;
}

export function getPreviewRoleHeader(): string | null {
  return inMemoryPreviewRoleId;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };

  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemoryAuthToken) {
    headers['Authorization'] = `Bearer ${inMemoryAuthToken}`;
  }
  if (inMemoryPreviewRoleId) {
    headers['x-preview-role'] = inMemoryPreviewRoleId;
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let errMessage = `Request failed (${res.status})`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) errMessage = data.error;
    } catch {
      // ignore json parse error
    }
    throw new ApiError(errMessage, res.status);
  }

  return (await res.json()) as T;
}

export async function apiDownloadBlob(path: string, fileName: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (inMemoryAuthToken) headers['Authorization'] = `Bearer ${inMemoryAuthToken}`;
  if (inMemoryPreviewRoleId) headers['x-preview-role'] = inMemoryPreviewRoleId;
  const res = await fetch(path, { headers });
  if (!res.ok) {
    throw new ApiError(`Download failed (${res.status})`, res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
