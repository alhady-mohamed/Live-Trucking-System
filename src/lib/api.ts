import {
  handleLocalApiRequest,
  handleLocalBackupDownload,
  setWorkspacePreviewRole,
} from './workspaceRouter.ts';

// Session token retained for compatibility with callers; auth is backed by Firebase Auth.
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
  setWorkspacePreviewRole(roleId);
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
  if (path.startsWith('/api/')) {
    try {
      return await handleLocalApiRequest<T>(path, options);
    } catch (err) {
      const status =
        typeof err === 'object' && err !== null && 'status' in err
          ? Number((err as { status?: unknown }).status) || 400
          : 400;
      const message = err instanceof Error ? err.message : 'Request failed.';
      throw new ApiError(message, status);
    }
  }

  const res = await fetch(path, options);
  if (!res.ok) {
    throw new ApiError(`Request failed (${res.status})`, res.status);
  }
  return (await res.json()) as T;
}

export async function apiDownloadBlob(path: string, fileName: string): Promise<void> {
  if (path.startsWith('/api/backups/')) {
    try {
      await handleLocalBackupDownload(path, fileName);
      return;
    } catch (err) {
      const status =
        typeof err === 'object' && err !== null && 'status' in err
          ? Number((err as { status?: unknown }).status) || 400
          : 400;
      throw new ApiError(err instanceof Error ? err.message : 'Download failed.', status);
    }
  }

  const res = await fetch(path);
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
