# IntentFlow Design System (Phase 15-E)

## 1. Design Philosophy
Classic enterprise software meets modern minimalism — calm, trustworthy, organized, and practical (inspired by Linear, Notion, GitHub, and Basecamp). Zero gradients, zero neon colors, zero glassmorphism, zero backdrop blur, and zero decorative AI sparkle icons.

## 2. Color Tokens (`frontend/src/styles/globals.css`)

### Light Theme (Default)
- `--background`: `#f7f7f5`
- `--surface`: `#ffffff`
- `--surface-subtle`: `#f4f4f1`
- `--sidebar`: `#f0f0ed`
- `--text-primary`: `#202124`
- `--text-secondary`: `#5f6368`
- `--text-muted`: `#737373`
- `--border`: `#dddfe2`
- `--border-strong`: `#c6c9ce`
- `--primary`: `#344d67` (`--primary-hover`: `#293f55`, `--primary-foreground`: `#ffffff`)
- `--success`: `#287a4b` (`--success-bg`: `#ecf7f0`)
- `--warning`: `#a56c16` (`--warning-bg`: `#fdf6e9`)
- `--danger`: `#b54747` (`--danger-bg`: `#fcf1f1`)
- `--selected`: `#e1e7ec`

### Dark Theme (`.dark`)
- `--background`: `#181a1b`
- `--surface`: `#222425`
- `--surface-subtle`: `#1d1f20`
- `--sidebar`: `#1d1f20`
- `--text-primary`: `#e8e8e8`
- `--text-secondary`: `#a1a1aa`
- `--text-muted`: `#8e8e98`
- `--border`: `#35383a`
- `--border-strong`: `#474b4e`
- `--primary`: `#8aa9c7` (`--primary-hover`: `#a0bad4`, `--primary-foreground`: `#14171a`)
- `--success`: `#6ba583` (`--success-bg`: `rgba(107, 165, 131, 0.14)`)
- `--warning`: `#c7a15c` (`--warning-bg`: `rgba(199, 161, 92, 0.14)`)
- `--danger`: `#d17878` (`--danger-bg`: `rgba(209, 120, 120, 0.14)`)
- `--selected`: `#353d44`

Theme preference (`"light" | "dark" | "system"`) is managed by `ThemeProvider` (`frontend/src/components/theme/ThemeProvider.tsx`) and persisted solely under `localStorage["intentflow-theme"]`.

## 3. Typography, Spacing & Borders
- **Font Stack**: `"Inter", "Segoe UI", system-ui, -apple-system, Arial, sans-serif` (body `14px` / `1.5`), monospace (`"JetBrains Mono", "Cascadia Code", "Consolas", ui-monospace, monospace`) for IDs/SKUs/JSON, and `.tabular-nums` for financial/numeric columns.
- **Spacing**: `4px`-based increments (`h-9` inputs/buttons, `h-14` top header, `w-60` expanded / `w-16` collapsed sidebar, `p-5` cards).
- **Borders & Radius**: `1px` solid `var(--border)`, `rounded` (`4px`) / `rounded-md` (`6px`) flat surfaces.
