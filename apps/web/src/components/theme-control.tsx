"use client";

import { usePathname } from "next/navigation";
import { useId, useLayoutEffect, useState } from "react";
import { Select } from "@/components/ui";
import { themeController, type ThemeChoice } from "@/lib/theme";

/** The footer's System / Light / Dark choice. */
export function ThemeControl() {
  const id = useId();
  const pathname = usePathname();
  const [choice, setChoice] = useState<ThemeChoice>("system");

  // Re-applied on navigation because React may have rebuilt <html> and <head>.
  useLayoutEffect(() => {
    const theme = themeController();
    theme.apply();
    setChoice(theme.get());
  }, [pathname]);

  return (
    <div className="mt-2 flex items-center gap-2">
      <label htmlFor={id}>Theme</label>
      <Select
        id={id}
        className="w-auto"
        value={choice}
        onChange={e => {
          const next = e.target.value as ThemeChoice;
          themeController().set(next);
          setChoice(next);
        }}
      >
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </Select>
    </div>
  );
}
