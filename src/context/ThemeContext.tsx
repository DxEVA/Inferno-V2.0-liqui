import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  resolveStoredTheme,
  THEME_STORAGE_KEY,
  type ThemeMode,
} from '../theme/palettes';
import {
  WORKSPACE_RESTORED_EVENT,
  type WorkspaceBackupSnapshot,
  type WorkspaceRestoreMode,
} from '../services/workspaceBackup';

interface ThemeContextValue {
  theme: ThemeMode;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  setTheme: () => {},
  toggleTheme: () => {},
});

function readInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    const domTheme = document.documentElement.dataset.theme;
    if (domTheme === 'light' || domTheme === 'dark') {
      return domTheme;
    }
    return resolveStoredTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'dark';
  }
}

const THEME_COLOR_HEX: Record<ThemeMode, string> = {
  dark: '#090A0D',
  light: '#F8F9FB',
};

export function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.theme = theme;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
  root.style.colorScheme = theme;

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', THEME_COLOR_HEX[theme]);
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemeMode>(readInitialTheme);

  useEffect(() => {
    applyThemeToDocument(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, [theme]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onWorkspaceRestored = (event: Event) => {
      const detail = (
        event as CustomEvent<{ mode: WorkspaceRestoreMode; snapshot: WorkspaceBackupSnapshot }>
      ).detail;
      if (detail?.mode === 'replace' && detail.snapshot?.preferences?.theme) {
        const nextTheme = detail.snapshot.preferences.theme;
        if (nextTheme === 'dark' || nextTheme === 'light') {
          setThemeState(nextTheme);
        }
      }
    };
    window.addEventListener(WORKSPACE_RESTORED_EVENT, onWorkspaceRestored);
    return () => window.removeEventListener(WORKSPACE_RESTORED_EVENT, onWorkspaceRestored);
  }, []);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const value = useMemo(
    () => ({ theme, setTheme, toggleTheme }),
    [theme, setTheme, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
