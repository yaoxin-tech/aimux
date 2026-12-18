import { reportConnectionFailure, reportConnectionSuccess } from '@/stores/connection';

export class ApiError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(message: string, status = 0, details: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

type JsonBody = Record<string, unknown> | undefined;

async function request<T>(url: string, init?: RequestInit & { json?: JsonBody }): Promise<T> {
  const { json, ...rest } = init || {};
  let response: Response;
  try {
    response = await fetch(url, {
      ...rest,
      headers: {
        ...(json ? { 'content-type': 'application/json' } : {}),
        ...(json ? { 'x-aimux-request': '1' } : {}),
        ...rest.headers,
      },
      ...(json ? { body: JSON.stringify(json) } : {}),
    });
  } catch {
    reportConnectionFailure(0);
    throw new ApiError('无法连接本地管理接口，请确认 aimux dashboard 正在运行');
  }

  const data = await response.json().catch(() => null) as ({ error?: string } & T) | null;
  if (!response.ok) {
    reportConnectionFailure(response.status);
    throw new ApiError(data?.error || `请求失败（HTTP ${response.status}）`, response.status, data);
  }
  reportConnectionSuccess();
  return data as T;
}

export function getJson<T>(url: string): Promise<T> {
  return request<T>(url);
}

export function postJson<T>(url: string, json: JsonBody = {}): Promise<T> {
  return request<T>(url, { method: 'POST', json });
}
