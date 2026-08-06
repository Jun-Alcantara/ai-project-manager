"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import { api, type ModuleKey, type User } from "@/lib/api";

type AuthState = {
  user: User | null;
  isLoading: boolean;
  /**
   * Whether the signed-in user's role grants a module. Drives what the sidebar
   * shows; the server enforces the same rule on every request, so a stale
   * cached user can hide a module but never unlock one.
   */
  can: (module: ModuleKey) => boolean;
  /** Pull the session again — after a role or permission change lands. */
  refresh: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  register: (data: {
    firstName: string;
    lastName: string;
    email: string;
    password: string;
  }) => Promise<void>;
  /** Adopt a session created outside login/register (e.g. accepting an invite). */
  setSession: (token: string, user: User) => void;
  logout: () => void;
};

const AuthContext = createContext<AuthState | null>(null);

const TOKEN_KEY = "auth_token";
const USER_KEY = "auth_user";

function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

function loadUser(): User | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = localStorage.getItem(USER_KEY);
    return stored ? JSON.parse(stored) : null;
  } catch {
    return null;
  }
}

function saveAuth(token: string, user: User) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

function clearAuth() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(() => {
    if (typeof window === "undefined") return null;

    const storedUser = loadUser();
    const token = getStoredToken();

    if (storedUser && !token) {
      clearAuth();
      return null;
    }

    return storedUser;
  });

  const login = useCallback(async (email: string, password: string) => {
    const response = await api.auth.login(email, password);
    saveAuth(response.token, response.user);
    setUser(response.user);
  }, []);

  const register = useCallback(
    async (data: {
      firstName: string;
      lastName: string;
      email: string;
      password: string;
    }) => {
      const response = await api.auth.register(data);
      saveAuth(response.token, response.user);
      setUser(response.user);
    },
    [],
  );

  const setSession = useCallback((token: string, nextUser: User) => {
    saveAuth(token, nextUser);
    setUser(nextUser);
  }, []);

  const logout = useCallback(() => {
    clearAuth();
    setUser(null);
  }, []);

  const refresh = useCallback(async () => {
    const token = getStoredToken();
    if (!token) return;
    try {
      const fresh = await api.auth.me();
      saveAuth(token, fresh);
      setUser(fresh);
    } catch {
      // A dead session is already handled by the 401 path in `request`; a
      // transient failure should leave the cached user in place rather than
      // signing someone out mid-task.
    }
  }, []);

  // The cached user predates the current permissions whenever an admin has
  // changed a role since this tab last loaded. One read on mount settles that.
  useEffect(() => {
    const token = getStoredToken();
    if (!token) return;

    let cancelled = false;
    api.auth
      .me()
      .then((fresh) => {
        if (cancelled) return;
        saveAuth(token, fresh);
        setUser(fresh);
      })
      .catch(() => {
        // A dead session is already handled by the 401 path in `request`; a
        // transient failure should leave the cached user in place rather than
        // signing someone out mid-task.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const can = useCallback(
    (module: ModuleKey) => user?.permissions?.includes(module) ?? false,
    [user],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading: false,
        can,
        refresh,
        login,
        register,
        setSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}
