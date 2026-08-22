export function Header() {
  return (
    <header class="flex h-[52px] flex-none items-center gap-2.5 border-b border-edge bg-rail pr-3.5 pl-4">
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <rect width="20" height="20" rx="5.5" fill="#1d1c19" />
        <circle cx="10" cy="8.4" r="3.1" fill="#dea645" />
        <path d="M4.6 14.6 h10.8" stroke="#007e4b" stroke-width="2.2" stroke-linecap="round" />
      </svg>
      <span class="text-[14.5px] font-semibold tracking-[-0.02em]">Solios3D</span>
      <span class="text-[14px] text-ink-30">/</span>
      <span class="flex h-[26px] items-center gap-1.5 rounded-[7px] bg-tint px-2 text-[13px] font-medium">
        Hamburg
      </span>

      <div class="flex-1" />

      <span class="flex h-8 items-center gap-2 rounded-lg border border-edge bg-surface px-3 text-[12.5px] font-medium shadow-card">
        <span class="size-[7px] rounded-full bg-cooling" />
        Matrix mode
      </span>
    </header>
  );
}
