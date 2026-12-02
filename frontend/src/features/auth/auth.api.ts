import {
  API_BASE_URL,
  ApiClientError,
  clearCachedCsrfToken,
  mutateJsonAndValidate,
  requestAndValidate,
} from "../../services/api-client";
import {
  authUserResponseSchema,
  logoutResponseSchema,
  type AuthenticatedUserDto,
  type LoginRequest,
} from "./auth.schemas";

export async function fetchCurrentUser(): Promise<AuthenticatedUserDto | null> {
  try {
    const result = await requestAndValidate(`${API_BASE_URL}/auth/me`, authUserResponseSchema);
    return result.data.data.user;
  } catch (err) {
    if (err instanceof ApiClientError && err.statusCode === 401) {
      return null;
    }
    throw err;
  }
}

export async function loginWithCredentials(input: LoginRequest): Promise<AuthenticatedUserDto> {
  // Always ensure pre-auth CSRF token is fresh before login, then clear after login so next mutation fetches a session-bound token
  clearCachedCsrfToken();
  const result = await mutateJsonAndValidate(`${API_BASE_URL}/auth/login`, authUserResponseSchema, {
    method: "POST",
    body: input,
  });
  clearCachedCsrfToken();
  return result.data.data.user;
}

export async function logoutSession(): Promise<void> {
  clearCachedCsrfToken();
  try {
    await mutateJsonAndValidate(`${API_BASE_URL}/auth/logout`, logoutResponseSchema, {
      method: "POST",
    });
  } finally {
    clearCachedCsrfToken();
  }
}
