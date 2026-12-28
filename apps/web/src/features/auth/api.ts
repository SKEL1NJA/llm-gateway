import { apiRequest, ApiError } from "@/lib/api";

export interface User {
  id: string;
  email: string;
}

interface Envelope<T> {
  data: T;
}

export async function fetchCurrentUser(): Promise<User | null> {
  try {
    const result = await apiRequest<Envelope<User>>("/v1/auth/me");
    return result.data;
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return null;
    }
    throw error;
  }
}

export interface Credentials {
  email: string;
  password: string;
}

export async function login(credentials: Credentials): Promise<User> {
  const result = await apiRequest<Envelope<User>>("/v1/auth/login", {
    method: "POST",
    body: credentials,
  });
  return result.data;
}

export async function register(credentials: Credentials): Promise<User> {
  const result = await apiRequest<Envelope<User>>("/v1/auth/register", {
    method: "POST",
    body: credentials,
  });
  return result.data;
}

export async function logout(): Promise<void> {
  await apiRequest<void>("/v1/auth/logout", { method: "POST" });
}
