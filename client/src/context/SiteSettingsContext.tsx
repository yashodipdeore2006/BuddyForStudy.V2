import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { apiFetch } from "@/lib/api";
import { DEFAULT_SITE_SETTINGS, type SiteSettings } from "@/types/siteSettings";

type SiteSettingsContextValue = {
  settings: SiteSettings;
  loading: boolean;
};

const SiteSettingsContext = createContext<SiteSettingsContextValue>({
  settings: DEFAULT_SITE_SETTINGS,
  loading: true,
});

function uniqueFooterLinks(links: SiteSettings["footerLinks"]): SiteSettings["footerLinks"] {
  const seen = new Set<string>();
  const allowedGroups = new Set(["company", "discover", "plans_support", "policies"]);

  return links.filter((link) => {
    if (!link || typeof link !== "object") return false;

    const label = typeof link.label === "string" ? link.label.trim() : "";
    const href = typeof link.href === "string" ? link.href.trim() : "";
    const group = typeof link.group === "string" ? link.group : "";
    const normalizedHref = href.toLowerCase();
    const hasSafeDestination = (href.startsWith("/") && !href.startsWith("//"))
      || normalizedHref.startsWith("https://")
      || normalizedHref.startsWith("http://");

    // CMS values are runtime data: never render an unlabeled or unsafe footer link.
    if (!label || !href || !allowedGroups.has(group) || !hasSafeDestination) return false;

    const key = [group, label.toLowerCase(), href].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function mergeSettings(value: unknown): SiteSettings {
  if (!value || typeof value !== "object") return DEFAULT_SITE_SETTINGS;
  const received = value as Partial<SiteSettings>;
  return {
    brand: { ...DEFAULT_SITE_SETTINGS.brand, ...(received.brand || {}) },
    contact: { ...DEFAULT_SITE_SETTINGS.contact, ...(received.contact || {}) },
    socialLinks: { ...DEFAULT_SITE_SETTINGS.socialLinks, ...(received.socialLinks || {}) },
    footerLinks: uniqueFooterLinks(Array.isArray(received.footerLinks) ? received.footerLinks : DEFAULT_SITE_SETTINGS.footerLinks),
  };
}

export function SiteSettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<SiteSettings>(DEFAULT_SITE_SETTINGS);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await apiFetch<{ settings?: unknown }>("/api/public/site-settings", { cache: "no-store" });
      setSettings(mergeSettings(response.settings));
    } catch {
      // The bundled, known-safe brand defaults keep the global shell usable
      // while the public settings service is unavailable.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const refresh = () => { void load(); };
    window.addEventListener("bfs:site-settings-updated", refresh);
    return () => window.removeEventListener("bfs:site-settings-updated", refresh);
  }, [load]);

  const value = useMemo(() => ({ settings, loading }), [settings, loading]);
  return <SiteSettingsContext.Provider value={value}>{children}</SiteSettingsContext.Provider>;
}

export function useSiteSettings() {
  return useContext(SiteSettingsContext);
}
