import { ChevronRight } from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { ROUTE_UUID_RE, SEGMENT_LABELS } from "./navigation.config";

export function Breadcrumbs() {
  const { pathname } = useLocation();
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 0) return null;

  const crumbs = segments.map((seg, idx) => {
    const href = `/${segments.slice(0, idx + 1).join("/")}`;
    const label = ROUTE_UUID_RE.test(seg)
      ? "Details"
      : (SEGMENT_LABELS[seg] ?? seg.replace(/-/g, " "));
    const isLast = idx === segments.length - 1;
    const targetHref = href === "/app" ? "/app/overview" : href;
    return { href: targetHref, label, isLast };
  });

  return (
    <nav aria-label="Breadcrumb" className="hidden items-center gap-1.5 text-xs text-muted lg:flex">
      {crumbs.map((c, idx) => (
        <span key={c.href + idx} className="inline-flex items-center gap-1.5">
          {idx > 0 ? (
            <ChevronRight className="h-3.5 w-3.5 text-muted/60" aria-hidden="true" />
          ) : null}
          {c.isLast ? (
            <span className="font-medium text-foreground">{c.label}</span>
          ) : (
            <Link to={c.href} className="hover:text-foreground">
              {c.label}
            </Link>
          )}
        </span>
      ))}
    </nav>
  );
}
